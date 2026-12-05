import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import { buildContext } from '../src/core/context.js';
import { runEngine } from '../src/core/engine.js';
import { scanRepo } from '../src/core/scanner.js';
import { PROFILES } from '../src/core/types.js';
import { VERSION } from '../src/version.js';
import { buildSampleRepo, makeTmp, w } from './fixtures.js';

test('brief never embeds file contents, so secrets cannot leak', () => {
  const root = buildSampleRepo();
  const r = runEngine(root, {});
  const pkg = buildContext(r, { write: true });

  // the .env values below exist in the repo; the brief is metadata-only
  const allArtifacts = pkg.artifacts.map((a) => a.content).join('\n');
  assert.ok(!allArtifacts.includes('abc123hunter2'), 'secret value must never appear');
  assert.ok(!allArtifacts.includes('postgres://user:pass@localhost/db'), 'db url must never appear');
  // and the .env file itself only appears as a path/class/tokens row
  const filesJson = pkg.artifacts.find((a) => a.name === 'files.json')!.content;
  assert.ok(filesJson.includes('.env'), '.env is listed as metadata (by design)');
});

test('symlinked directories are not followed', () => {
  const root = makeTmp();
  w(root, 'real/inside.ts', 'export const a = 1;\n');
  w(root, 'package.json', '{"name":"link-test","version":"1.0.0"}');
  fs.symlinkSync(path.join(root, 'real'), path.join(root, 'link'));

  const scan = scanRepo(root, PROFILES.balanced);
  const paths = scan.files.map((f) => f.path);
  assert.ok(paths.includes('real/inside.ts'), 'real dir is scanned');
  assert.ok(!paths.some((p) => p.startsWith('link/')), 'symlinked dir must not be walked');
});

test('scan stays inside the repo root by construction (no upward traversal)', () => {
  const root = makeTmp();
  w(root, 'inner/file.ts', 'export const a = 1;\n');
  w(root, 'outer-sibling.txt', 'must not be scanned when root is inner/');
  fs.mkdirSync(path.join(root, 'inner', 'node_modules'), { recursive: true });
  w(root, 'inner/node_modules/dep.js', 'module.exports = 1;');
  const scan = scanRepo(path.join(root, 'inner'), PROFILES.balanced);
  assert.ok(scan.files.every((f) => !f.path.startsWith('..')), 'no path may escape the scan root');
  assert.ok(!scan.files.some((f) => f.path.includes('node_modules')));
});

test('VERSION matches package.json (single source of truth)', async () => {
  const pkg = JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf8')) as {
    version: string;
  };
  assert.equal(VERSION, pkg.version);
  const changelog = fs.readFileSync(path.resolve('CHANGELOG.md'), 'utf8');
  assert.ok(changelog.includes(`## [${VERSION}]`), 'CHANGELOG must carry the current version');
});

test('out_dir escapes are rejected before anything is written', () => {
  const root = buildSampleRepo();
  const outside = makeTmp();
  const r = runEngine(root, {});
  const escapes = [
    '../outside-context', // upward traversal
    path.join(outside, 'stolen-context'), // absolute outside the repo
    '../../' + path.basename(outside), // long traversal to a sibling
  ];
  for (const out of escapes) {
    assert.throws(
      () => buildContext(r, { write: true, outDir: out }),
      /escapes the repository root|resolves outside/,
      `out_dir "${out}" must be rejected`,
    );
  }
  // nothing was created outside the repo by any of the attempts
  assert.ok(!fs.existsSync(path.join(outside, 'stolen-context')));
  const marker = path.join(outside, 'canary.txt');
  fs.writeFileSync(marker, 'untouched');
  assert.ok(!fs.readdirSync(outside).includes('PROJECT.md'));
});

test('out_dir pointing at the repo root, .git, or a symlink is rejected', () => {
  const root = buildSampleRepo();
  const r = runEngine(root, {});
  assert.throws(() => buildContext(r, { write: true, outDir: '.' }), /root itself/);
  assert.throws(() => buildContext(r, { write: true, outDir: '.git/hooks' }), /\.git/);

  const target = makeTmp();
  w(target, 'PROJECT.md', 'already here');
  fs.symlinkSync(target, path.join(root, 'leaky'));
  assert.throws(() => buildContext(r, { write: true, outDir: 'leaky' }), /symlink/);
  // the symlinked target was not overwritten
  assert.equal(
    fs.readFileSync(path.join(target, 'PROJECT.md'), 'utf8'),
    'already here',
    'artifact must not overwrite files through a symlink',
  );
});

test('legitimate out_dir inside the repo still works', () => {
  const root = buildSampleRepo();
  const r = runEngine(root, {});
  const pkg = buildContext(r, { write: true, outDir: 'tmp-brief' });
  assert.equal(pkg.written, true);
  assert.equal(fs.readdirSync(path.join(root, 'tmp-brief')).length, 4);
});
