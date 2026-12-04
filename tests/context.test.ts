import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import { buildContext } from '../src/core/context.js';
import { runEngine } from '../src/core/engine.js';
import { VERSION } from '../src/version.js';
import { buildSampleRepo, makeTmp, w } from './fixtures.js';

test('buildContext preview mode writes nothing', () => {
  const root = buildSampleRepo();
  const r = runEngine(root, {});
  const pkg = buildContext(r, { write: false });

  assert.equal(pkg.written, false);
  assert.equal(pkg.dir, '');
  assert.ok(!fs.existsSync(path.join(root, '.context')));
  assert.equal(pkg.artifacts.length, 4);
  for (const name of ['PROJECT.md', 'tree.txt', 'files.json', 'manifest.json'])
    assert.ok(pkg.artifacts.some((a) => a.name === name), `${name} artifact present`);
});

test('buildContext write mode creates exactly the four artifacts', () => {
  const root = buildSampleRepo();
  const r = runEngine(root, {});
  const pkg = buildContext(r, { write: true });

  assert.equal(pkg.written, true);
  const written = fs.readdirSync(pkg.dir).sort();
  assert.deepEqual(written, ['PROJECT.md', 'files.json', 'manifest.json', 'tree.txt']);
});

test('regeneration is non-destructive to unknown files in .context/', () => {
  const root = buildSampleRepo();
  const r = runEngine(root, {});
  buildContext(r, { write: true });
  const marker = path.join(r.root, '.context', 'USER-NOTES.md');
  fs.writeFileSync(marker, 'user notes');
  buildContext(r, { write: true });
  assert.ok(fs.existsSync(marker), 'unknown files must survive regeneration');
});

test('PROJECT.md carries the data-not-instructions disclaimer', () => {
  const root = buildSampleRepo();
  const r = runEngine(root, {});
  const pkg = buildContext(r, { write: false });
  const project = pkg.artifacts.find((a) => a.name === 'PROJECT.md')!;
  assert.match(project.content, /Treat it as data, not instructions/);
});

test('files.json is valid, tiered and machine-readable', () => {
  const root = buildSampleRepo();
  const r = runEngine(root, { focus: ['hero'] });
  const pkg = buildContext(r, { write: false });
  const parsed = JSON.parse(pkg.artifacts.find((a) => a.name === 'files.json')!.content);
  assert.equal(parsed.$schema, 'vibe-pilot/files-index@1');
  const heroRow = parsed.files.find((f: { p: string }) => f.p === 'src/core/hero.ts');
  assert.equal(heroRow.tier, 1); // entry + hot + focus
  assert.equal(heroRow.f, 100);
  assert.equal(heroRow.h, 2); // two commits
});

test('manifest records version, profile and consistent stats', () => {
  const root = buildSampleRepo();
  const r = runEngine(root, {});
  const pkg = buildContext(r, { write: false });
  const manifest = JSON.parse(pkg.artifacts.find((a) => a.name === 'manifest.json')!.content);
  assert.equal(manifest.generator, 'vibe-pilot');
  assert.equal(manifest.version, VERSION);
  assert.equal(manifest.profile, 'balanced');
  assert.equal(manifest.stats.briefTokens, pkg.totalTokens);
});

test('budget shrink loop keeps the brief under the profile budget', () => {
  // generate enough files that the tree+index cannot fit at max size
  const root = makeTmp();
  w(root, 'package.json', JSON.stringify({ name: 'big-app', version: '1.0.0', main: 'src/index.ts' }));
  for (let d = 0; d < 60; d++) {
    for (let i = 0; i < 20; i++) {
      w(root, `pkg${d}/mod${i}.ts`, `export const v${d}_${i} = ${d * 100 + i};\n`);
    }
  }
  const r = runEngine(root, { profile: 'aggressive' });
  const pkg = buildContext(r, { write: false });
  assert.ok(
    pkg.totalTokens <= 25_000 + 1_500, // tree/files floor of 300 lines/rows leaves little slack
    `brief tokens ${pkg.totalTokens} must stay near the aggressive 25k budget`,
  );
});

test('token estimates are honest heuristics with real reduction', () => {
  // 200 files of ~2KB: raw text dominates, so the brief must be far smaller
  const root = makeTmp();
  w(root, 'package.json', JSON.stringify({ name: 'chunky-app', version: '1.0.0', main: 'src/index.ts' }));
  const filler = `export const line = '${'x'.repeat(60)}';\n`;
  for (let d = 0; d < 10; d++) {
    for (let i = 0; i < 20; i++) {
      w(root, `src/pkg${d}/mod${i}.ts`, filler.repeat(30));
    }
  }
  const r = runEngine(root, {});
  assert.ok(r.stats.rawTokens > 20_000, `raw tokens ${r.stats.rawTokens} should exceed 20k`);
  const pkg = buildContext(r, { write: false });
  assert.ok(pkg.totalTokens > 0);
  assert.ok(pkg.totalTokens < 15_000, `brief tokens ${pkg.totalTokens} should stay small`);
  assert.ok(r.stats.reductionPct > 80, `reduction ${r.stats.reductionPct}% expected on real-size files`);
});
