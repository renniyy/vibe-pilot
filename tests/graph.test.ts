import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildGraph } from '../src/core/graph.js';
import { scanRepo } from '../src/core/scanner.js';
import { PROFILES } from '../src/core/types.js';
import { buildSampleRepo } from './fixtures.js';

test('buildGraph detects entries via main/bin with dist->src fallback', () => {
  const root = buildSampleRepo();
  const scan = scanRepo(root, PROFILES.balanced);
  const g = buildGraph(root, scan.files);

  assert.ok(g.entries.includes('src/index.ts'), 'main -> dist/index.js must fall back to src/index.ts');
  assert.ok(g.entries.includes('src/cli.ts'), 'bin -> dist/cli.js must fall back to src/cli.ts');
  assert.ok(g.entries.includes('app/__init__.py'), 'python single-package layout entry');
});

test('buildGraph resolves relative imports into edges', () => {
  const root = buildSampleRepo();
  const scan = scanRepo(root, PROFILES.balanced);
  const g = buildGraph(root, scan.files);

  assert.deepEqual(g.imports.get('src/index.ts'), ['src/core/hero.ts']);
  assert.deepEqual(g.imports.get('src/core/hero.ts'), ['src/core/util.ts']);
  assert.deepEqual(g.imports.get('src/cli.ts'), ['src/core/hero.ts']);
  assert.deepEqual(
    [...g.importedBy.get('src/core/hero.ts')!].sort(),
    ['src/cli.ts', 'src/index.ts', 'tests/hero.test.ts'],
  );

  const allEdges = [...g.imports.values()].reduce((n, l) => n + l.length, 0);
  assert.equal(g.edgeCount, allEdges);
});

test('buildGraph resolves python relative and absolute imports', () => {
  const root = buildSampleRepo();
  const scan = scanRepo(root, PROFILES.balanced);
  const g = buildGraph(root, scan.files);

  assert.ok(g.imports.get('app/main.py')?.includes('app/helpers.py'));
  assert.ok(g.imports.get('app/__init__.py')?.includes('app/helpers.py'));
});

test('reachability: orphans are cold, reachable files are not', () => {
  const root = buildSampleRepo();
  const scan = scanRepo(root, PROFILES.balanced);
  const g = buildGraph(root, scan.files);

  assert.ok(g.cold.includes('src/orphan.ts'), 'unimported source file must be cold');
  for (const e of g.entries) assert.ok(!g.cold.includes(e), `entry ${e} must not be cold`);
  assert.ok(g.reachable.has('src/core/util.ts'), 'transitively reachable file');
  // nested/fine.ts is a source file nothing imports -> cold (no exemption applies)
  assert.ok(g.cold.includes('nested/fine.ts'));
});

test('workspace packages are registered from the root package', () => {
  const root = buildSampleRepo();
  const scan = scanRepo(root, PROFILES.balanced);
  const g = buildGraph(root, scan.files);
  assert.ok(g.workspacePackages.some((p) => p.name === 'fixture-app'));
});
