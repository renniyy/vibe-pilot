import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import { VERSION } from '../src/version.js';

function readJson(p: string): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(path.resolve(p), 'utf8')) as Record<string, unknown>;
}

test('server.json satisfies the MCP registry schema requirements', () => {
  const s = readJson('server.json');
  // name: reverse-DNS, exactly one slash, no spaces
  assert.match(String(s.name), /^[a-zA-Z0-9.-]+\/[a-zA-Z0-9._-]+$/, 'name must be reverse-DNS');
  // description: 1..100 chars
  const desc = String(s.description);
  assert.ok(desc.length >= 1 && desc.length <= 100, `description must be 1..100 chars, got ${desc.length}`);
  // version: exact, never a range
  assert.equal(s.version, VERSION, 'server.json version must match src/version.ts');
  const pkgs = (s.packages ?? []) as Array<Record<string, unknown>>;
  assert.ok(pkgs.length > 0, 'package server needs at least one packages[] entry');
  for (const p of pkgs) {
    assert.ok(p.registryType, 'package entries need registryType (camelCase)');
    assert.ok(p.identifier, 'package entries need identifier');
    assert.ok(p.transport, 'package entries need transport');
    const v = String(p.version ?? '');
    assert.ok(/^\d+\.\d+\.\d+/.test(v), 'package version must be exact');
    assert.doesNotMatch(v, /[\^~><*]/, 'registry rejects version ranges');
    assert.notEqual(v, 'latest', 'registry rejects "latest"');
  }
});

test('package.json mcpName matches server.json name (registry rule)', () => {
  const pkg = readJson('package.json');
  const s = readJson('server.json');
  assert.equal(pkg.mcpName, s.name, 'mcpName must equal server.json name');
  assert.equal(pkg.version, VERSION);
});

test('glama.json and launch artifacts are present and coherent', () => {
  const g = readJson('glama.json');
  assert.equal(g.name, 'vibe-pilot');
  const transport = g.transport as unknown;
  assert.ok(Array.isArray(transport) && transport.includes('stdio'), 'glama.json must list stdio transport');
  for (const f of [
    'Dockerfile',
    '.dockerignore',
    'SECURITY.md',
    'LICENSE',
    'PUBLISHING.md',
    '.github/workflows/publish.yml',
    '.github/workflows/ci.yml',
  ]) {
    assert.ok(fs.existsSync(path.resolve(f)), `missing launch artifact: ${f}`);
  }
});

test('CI keeps running on main and publish only fires on version tags', () => {
  const ci = fs.readFileSync(path.resolve('.github/workflows/ci.yml'), 'utf8');
  assert.match(ci, /branches:\s*\[main\]/, 'CI must trigger on main');
  const pub = fs.readFileSync(path.resolve('.github/workflows/publish.yml'), 'utf8');
  assert.ok(pub.includes("tags: ['v"), 'publish must be tag-gated');
  assert.ok(pub.includes('npm publish'), 'publish workflow must publish');
  assert.ok(pub.includes('secrets.NPM_TOKEN'), 'token must come from secrets');
});
