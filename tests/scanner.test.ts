import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classifyFile, scanRepo } from '../src/core/scanner.js';
import { isBoilerplateDir, isGeneratedFile, isIgnored, parseGitignore } from '../src/core/ignore.js';
import { PROFILES } from '../src/core/types.js';
import { buildSampleRepo } from './fixtures.js';

test('classifyFile maps paths to the seven classes', () => {
  assert.equal(classifyFile('src/index.ts'), 'source');
  assert.equal(classifyFile('src/hero.test.ts'), 'test');
  assert.equal(classifyFile('tests/hero.test.ts'), 'test');
  assert.equal(classifyFile('app/conftest.py'), 'test');
  assert.equal(classifyFile('package.json'), 'config');
  assert.equal(classifyFile('.env'), 'config');
  assert.equal(classifyFile('Dockerfile'), 'config');
  assert.equal(classifyFile('README.md'), 'docs');
  assert.equal(classifyFile('logo.png'), 'assets');
  assert.equal(classifyFile('bundle.min.js'), 'generated');
  assert.equal(classifyFile('app.min.js'), 'generated');
  assert.equal(classifyFile('data.csv'), 'data');
});

test('generated-artifact patterns detect lockfiles and build output', () => {
  assert.ok(isGeneratedFile('package-lock.json'));
  assert.ok(isGeneratedFile('pnpm-lock.yaml'));
  assert.ok(isGeneratedFile('bundle.js.map'));
  assert.ok(isGeneratedFile('app.tsbuildinfo'));
  assert.ok(!isGeneratedFile('index.ts'));
});

test('boilerplate dirs are recognized at any depth', () => {
  assert.ok(isBoilerplateDir('node_modules', true));
  assert.ok(isBoilerplateDir('packages/a/node_modules/dep', true));
  assert.ok(isBoilerplateDir('packages/a/node_modules/dep.js', false));
  assert.ok(!isBoilerplateDir('src', true));
  assert.ok(!isBoilerplateDir('README.md', false));
});

test('gitignore parser: negation, dir-only, anchoring', () => {
  const rules = parseGitignore('node_modules/\n*.log\n!keep.log\n/build\n', '.gitignore');
  // dir-only, unanchored: matches the dir and everything inside it
  assert.ok(isIgnored('node_modules/dep', false, [rules]));
  assert.ok(isIgnored('node_modules', true, [rules]));
  // *.log matches junk.log but negation keeps keep.log
  assert.ok(isIgnored('a/junk.log', false, [rules]));
  assert.ok(!isIgnored('a/keep.log', false, [rules]));
  // anchored /build only matches root build
  assert.ok(isIgnored('build', true, [rules]));
  assert.ok(!isIgnored('nested/build', true, [rules]));
});

test('scanRepo walks a real fixture repo respecting ignores', () => {
  const root = buildSampleRepo();
  const scan = scanRepo(root, PROFILES.balanced);
  const paths = scan.files.map((f) => f.path);

  // gitignore + boilerplate pruning
  assert.ok(!paths.some((p) => p.startsWith('node_modules/')), 'node_modules must be pruned');
  assert.ok(!paths.includes('junk.log'), 'gitignored .log must be pruned');
  assert.ok(paths.includes('keep.log'), 'negated keep.log must survive');
  assert.ok(!paths.includes('nested/ignored.txt'), 'nested .gitignore must apply');

  // interesting files survive with the right class
  const byPath = new Map(scan.files.map((f) => [f.path, f]));
  assert.ok(byPath.get('src/index.ts')?.class === 'source');
  assert.ok(byPath.get('tests/hero.test.ts')?.class === 'test');
  assert.ok(byPath.get('.env')?.class === 'config');
  assert.ok(byPath.get('README.md')?.class === 'docs');
  // generated artifacts are classified, not scanned away: pruning to the
  // brief happens via profile.classes, the scan keeps them visible
  assert.equal(byPath.get('app.min.js')?.class, 'generated');

  // deterministic: same repo, same output (depth-first, per-directory sort)
  const again = scanRepo(root, PROFILES.balanced);
  assert.deepEqual(
    scan.files.map((f) => f.path),
    again.files.map((f) => f.path),
  );
});

test('scanRepo oversize guard flags big files for the brief filter', () => {
  const root = buildSampleRepo();
  const scan = scanRepo(root, { ...PROFILES.balanced, maxFileBytes: 10 });
  const pkgJson = scan.files.find((f) => f.path === 'package.json')!;
  assert.equal(pkgJson.oversize, true, 'oversize flag must be set');
  assert.ok(scan.skipped.some((s) => s.path === 'package.json' && s.reason === 'oversize'));
  assert.ok(scan.skipped.every((s) => s.size > 10));
});
