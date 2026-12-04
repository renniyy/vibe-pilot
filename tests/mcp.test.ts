import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { spawn } from 'node:child_process';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { buildServer } from '../src/mcp.js';
import { buildSampleRepo } from './fixtures.js';

async function connect() {
  const server = buildServer();
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  await server.connect(serverT);
  const client = new Client({ name: 'test-client', version: '1.0.0' }, { capabilities: {} });
  await client.connect(clientT);
  return client;
}

type AnyResult = { content: { type: string; text: string }[]; structuredContent?: unknown; isError?: boolean };

test('tools/list exposes the four tools in deterministic order', async () => {
  const client = await connect();
  const res = await client.listTools();
  assert.deepEqual(
    res.tools.map((t) => t.name),
    ['vibe_pilot_scan', 'get_context', 'focus', 'list_files'],
  );
  for (const t of res.tools) {
    assert.ok(t.description && t.description.length > 20, `${t.name} needs a description`);
  }
});

test('vibe_pilot_scan returns validated structured content', async () => {
  const root = buildSampleRepo();
  const client = await connect();
  const res = (await client.callTool({
    name: 'vibe_pilot_scan',
    arguments: { root },
  })) as unknown as AnyResult;

  assert.ok(!res.isError, `scan failed: ${res.content[0]?.text}`);
  const sc = res.structuredContent as Record<string, unknown>;
  assert.equal(sc.profile, 'balanced');
  assert.ok(typeof sc.files === 'number' && (sc.files as number) > 0);
  assert.ok(Array.isArray(sc.entries) && (sc.entries as string[]).includes('src/index.ts'));
  assert.ok(Array.isArray(sc.classes));
  assert.equal((res.content[0] as { text: string }).text.includes('# vibe-pilot scan'), true);
});

test('get_context is preview-only by default and writes on write=true', async () => {
  const root = buildSampleRepo();
  const client = await connect();

  const preview = (await client.callTool({
    name: 'get_context',
    arguments: { root },
  })) as unknown as AnyResult;
  assert.ok(!preview.isError);
  const sc = preview.structuredContent as Record<string, unknown>;
  assert.equal(sc.written, false, 'default must NOT write');
  assert.equal(sc.dir, '');
  assert.ok(!fs.existsSync(path.join(root, '.context')));

  const written = (await client.callTool({
    name: 'get_context',
    arguments: { root, write: true },
  })) as unknown as AnyResult;
  assert.ok(!written.isError);
  const wsc = written.structuredContent as Record<string, unknown>;
  assert.equal(wsc.written, true);
  assert.equal(
    (wsc.dir as string) && fs.readdirSync(wsc.dir as string).length,
    4,
    '.context must hold exactly four files',
  );
});

test('focus ranks matches and neighbors with structured results', async () => {
  const root = buildSampleRepo();
  const client = await connect();
  const res = (await client.callTool({
    name: 'focus',
    arguments: { root, query: 'hero' },
  })) as unknown as AnyResult;
  assert.ok(!res.isError);
  const sc = res.structuredContent as { terms: string[]; results: { path: string; score: number }[] };
  assert.deepEqual(sc.terms, ['hero']);
  assert.equal(sc.results[0]!.path, 'src/core/hero.ts');
  assert.equal(sc.results[0]!.score, 100);
});

test('list_files filters by class and paginates', async () => {
  const root = buildSampleRepo();
  const client = await connect();
  const res = (await client.callTool({
    name: 'list_files',
    arguments: { root, class: 'source', limit: 3 },
  })) as unknown as AnyResult;
  assert.ok(!res.isError);
  const sc = res.structuredContent as {
    total: number;
    shown: number;
    classFilter: string;
    files: { path: string; class: string }[];
  };
  assert.equal(sc.classFilter, 'source');
  assert.equal(sc.shown, 3);
  assert.ok(sc.total >= 3);
  assert.ok(sc.files.every((f) => f.class === 'source'));
});

test('errors are actionable: nonexistent root and not-a-directory', async () => {
  const client = await connect();
  const missing = (await client.callTool({
    name: 'vibe_pilot_scan',
    arguments: { root: '/nonexistent/path/xyz' },
  })) as unknown as AnyResult;
  assert.ok(missing.isError, 'missing root must return isError');
  assert.match(missing.content[0]!.text, /root path does not exist/);

  const root = buildSampleRepo();
  const notDir = (await client.callTool({
    name: 'list_files',
    arguments: { root: path.join(root, 'package.json') },
  })) as unknown as AnyResult;
  assert.ok(notDir.isError);
  assert.match(notDir.content[0]!.text, /not a directory/);
});

test('invalid tool arguments surface as actionable isError results', async () => {
  const client = await connect();
  const res = (await client.callTool({
    name: 'focus',
    arguments: { root: '/tmp' } as Record<string, unknown>, // missing required query
  })) as unknown as AnyResult;
  assert.ok(res.isError, 'missing required argument must be an error result');
  assert.match(res.content[0]!.text, /query/);
});

test('end-to-end: stdio transport answers the legacy JSON-RPC handshake', async () => {
  const cliPath = path.resolve('dist-test/src/cli.js');
  const child = spawn(process.execPath, [cliPath, 'mcp'], { stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d: Buffer) => {
    out += d.toString();
  });
  const send = (msg: unknown) => new Promise<void>((r) => child.stdin.write(JSON.stringify(msg) + '\n', () => r()));
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  await send({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'stdio-smoke', version: '0.0.0' },
    },
  });
  await sleep(100);
  await send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  await send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });

  // bounded wait for the tools/list response, then close stdin cleanly
  const deadline = Date.now() + 15_000;
  while (!/"id":2/.test(out) && Date.now() < deadline) await sleep(50);
  child.stdin.end();
  const code = await new Promise<number | null>((r) => child.on('exit', (c) => r(c)));

  assert.equal(code, 0, `stdio server exited with ${code}; output: ${out}`);
  const lines = out
    .split('\n')
    .filter((l) => l.trim().startsWith('{'))
    .map((l) => JSON.parse(l) as Record<string, unknown>);
  const init = lines.find((l) => l.id === 1) as { result?: { serverInfo?: { name: string } } };
  assert.equal(init.result?.serverInfo?.name, 'vibe-pilot');
  const list = lines.find((l) => l.id === 2) as {
    result?: { tools?: { name: string; outputSchema?: unknown }[] };
  };
  assert.deepEqual(list.result?.tools?.map((t) => t.name), [
    'vibe_pilot_scan',
    'get_context',
    'focus',
    'list_files',
  ]);
  assert.ok(list.result?.tools?.every((t) => t.outputSchema), 'every tool must declare outputSchema');
});
