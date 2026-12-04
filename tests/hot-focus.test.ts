import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeHot, rankByFocus, scoreFocus } from '../src/core/hot.js';
import { runEngine } from '../src/core/engine.js';
import { buildSampleRepo } from './fixtures.js';

test('computeHot finds hotspot files from git history', () => {
  const root = buildSampleRepo();
  const hot = computeHot(root, 30);
  // hero.ts was touched in both commits -> count 2 >= threshold 2
  assert.equal(hot.commits.get('src/core/hero.ts'), 2);
  assert.ok(hot.hot.has('src/core/hero.ts'));
  assert.ok(hot.totalCommits >= 2);
});

test('computeHot returns empty results outside a git repo', () => {
  const hot = computeHot('/tmp', 30); // /tmp is not a repo root with .git
  assert.equal(hot.totalCommits, 0);
  assert.equal(hot.hot.size, 0);
});

test('scoreFocus gives 100 to matches and 50 to 1-hop neighbors', () => {
  const root = buildSampleRepo();
  const r = runEngine(root, { focus: ['hero'] });

  assert.equal(r.focus!.scores.get('src/core/hero.ts'), 100);
  assert.equal(r.focus!.scores.get('src/core/util.ts'), 50); // importee
  assert.equal(r.focus!.scores.get('src/index.ts'), 50); // importer
  assert.equal(r.focus!.scores.get('src/cli.ts'), 50); // importer
  assert.equal(r.focus!.scores.get('src/orphan.ts'), undefined); // unrelated

  const ranked = rankByFocus(r.focus!, 10);
  assert.equal(ranked[0]!.path, 'src/core/hero.ts');
  assert.equal(ranked[0]!.score, 100);
});

test('scoreFocus clamps neighbor inheritance at 50..100', () => {
  const root = buildSampleRepo();
  const r = runEngine(root, { focus: ['hero', 'util'] });
  // util matches directly (100); hero is a 1-hop neighbor of util -> 50 max
  assert.equal(r.focus!.scores.get('src/core/util.ts'), 100);
  assert.equal(r.focus!.scores.get('src/core/hero.ts'), 100); // also a direct match
  assert.ok(r.focus!.scores.get('src/index.ts')! <= 100);
});

test('runEngine honors needGraph/needHot options', () => {
  const root = buildSampleRepo();
  const lite = runEngine(root, { needGraph: false, needHot: false });
  assert.equal(lite.stats.entries, 0);
  assert.equal(lite.stats.edges, 0);
  assert.equal(lite.stats.hotFiles, 0);
  assert.ok(lite.scan.files.length > 0, 'scan still runs');

  const full = runEngine(root, {});
  assert.ok(full.stats.entries >= 2);
  assert.ok(full.stats.edges >= 4);

  // focus forces the graph even when needGraph is false
  const forced = runEngine(root, { needGraph: false, focus: ['hero'] });
  assert.equal(forced.stats.entries, full.stats.entries);
});
