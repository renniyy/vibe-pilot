import assert from 'node:assert/strict';
import * as path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { buildSampleRepo } from './fixtures.js';

const CLI = path.resolve('dist-test/src/cli.js');

type AnyResult = { content: { type: string; text: string }[]; structuredContent?: unknown; isError?: boolean };

function randomPort(): number {
  return 20000 + Math.floor(Math.random() * 20000);
}

interface ServerProc {
  child: ReturnType<typeof spawn>;
  url: string;
}

async function startHttpServer(port: number, extraArgs: string[] = []): Promise<ServerProc> {
  const child = spawn(
    process.execPath,
    [CLI, 'mcp', '--http', '--port', String(port), ...extraArgs],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );
  let stderrText = '';
  child.stderr!.on('data', (d: Buffer) => {
    stderrText += d.toString();
  });
  const url = `http://127.0.0.1:${port}/mcp`;
  const probe = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' });
  const deadline = Date.now() + 20_000;
  for (;;) {
    if (Date.now() > deadline) {
      child.kill();
      throw new Error(`HTTP server never came up; stderr: ${stderrText}`);
    }
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: probe,
      });
      await res.arrayBuffer();
      return { child, url };
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
}

test('remote: MCP client round-trip over Streamable HTTP', async () => {
  const root = buildSampleRepo();
  const { child, url } = await startHttpServer(randomPort());
  try {
    const client = new Client({ name: 'http-test-client', version: '1.0.0' }, { capabilities: {} });
    const transport = new StreamableHTTPClientTransport(new URL(url));
    await client.connect(transport);

    const tools = await client.listTools();
    assert.deepEqual(
      tools.tools.map((t) => t.name),
      ['scan', 'get_context', 'focus', 'list_files'],
      'remote tool surface must match the stdio surface',
    );

    const res = (await client.callTool({ name: 'scan', arguments: { root } })) as unknown as AnyResult;
    assert.ok(!res.isError, `scan failed over http: ${res.content[0]?.text}`);
    const sc = res.structuredContent as Record<string, unknown>;
    assert.equal(sc.profile, 'balanced');
    assert.ok(typeof sc.files === 'number' && (sc.files as number) > 0);

    await client.close();
  } finally {
    child.kill();
  }
});

test('remote: bearer token gates the endpoint', async () => {
  const { child, url } = await startHttpServer(randomPort(), ['--token', 'sekrit-test-token']);
  try {
    const probe = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' });
    const noAuth = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: probe,
    });
    assert.equal(noAuth.status, 401);
    assert.equal(noAuth.headers.get('www-authenticate'), 'Bearer');

    const wrong = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        authorization: 'Bearer not-the-token',
      },
      body: probe,
    });
    assert.equal(wrong.status, 401);

    const client = new Client({ name: 'auth-client', version: '1.0.0' }, { capabilities: {} });
    const transport = new StreamableHTTPClientTransport(new URL(url), {
      requestInit: { headers: { authorization: 'Bearer sekrit-test-token' } },
    });
    await client.connect(transport);
    const tools = await client.listTools();
    assert.equal(tools.tools.length, 4, 'authenticated client must see the full tool surface');
    await client.close();
  } finally {
    child.kill();
  }
});

test('remote: non-loopback bind without a token is refused', () => {
  const res = spawnSync(
    process.execPath,
    [CLI, 'mcp', '--http', '--host', '0.0.0.0', '--port', '35555'],
    { encoding: 'utf8', timeout: 15_000 },
  );
  assert.notEqual(res.status, 0, 'must exit non-zero');
  assert.match(res.stderr, /refusing to bind .* without a bearer token/);
});
