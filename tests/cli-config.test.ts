import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { buildSampleRepo, makeTmp, w } from './fixtures.js';

const CLI = path.resolve('dist-test/src/cli.js');

interface CliResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

function cli(args: string[], cwd?: string): CliResult {
  const res = spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8',
    cwd: cwd ?? process.cwd(),
  });
  return { status: res.status, stdout: res.stdout, stderr: res.stderr };
}

test('cli shebang is preserved and build output exists', () => {
  const built = fs.readFileSync(CLI, 'utf8');
  assert.match(built.slice(0, 40), /^#!\/usr\/bin\/env node/);
});

test('scan prints a human report and --json a machine report', () => {
  const root = buildSampleRepo();

  const human = cli(['scan', root]);
  assert.equal(human.status, 0);
  assert.match(human.stdout, /vibe-pilot/);
  assert.match(human.stdout, /raw tokens/);

  const json = cli(['scan', root, '--json']);
  assert.equal(json.status, 0);
  const parsed = JSON.parse(json.stdout) as { meta: { name: string }; profile: string };
  assert.equal(parsed.meta.name, 'fixture-app');
  assert.equal(parsed.profile, 'balanced');
});

test('vibe-pilot.config.json supplies defaults; CLI flags win', () => {
  const root = buildSampleRepo();
  w(root, 'vibe-pilot.config.json', JSON.stringify({ profile: 'aggressive', hotDays: 7 }));

  const fromConfig = cli(['scan', root, '--json']);
  assert.equal(fromConfig.status, 0);
  const cfg = JSON.parse(fromConfig.stdout) as { profile: string; hot: { hotDays: number } };
  assert.equal(cfg.profile, 'aggressive', 'profile should come from the config file');
  assert.equal(cfg.hot.hotDays, 7, 'hotDays should come from the config file');

  const fromFlag = cli(['scan', root, '--json', '-p', 'conservative']);
  const flag = JSON.parse(fromFlag.stdout) as { profile: string };
  assert.equal(flag.profile, 'conservative', 'CLI flag must override the config file');
});

test('focus falls back to config.focus when no terms are given', () => {
  const root = buildSampleRepo();
  w(root, 'vibe-pilot.config.json', JSON.stringify({ profile: 'balanced', focus: 'hero' }));

  const res = cli(['focus'], root);
  assert.equal(res.status, 0, `focus failed: ${res.stderr}`);
  assert.match(res.stdout, /src\/core\/hero\.ts/);

  const explicit = cli(['focus', 'util'], root);
  assert.equal(explicit.status, 0);
  assert.match(explicit.stdout, /src\/core\/util\.ts/);
  assert.ok(!explicit.stdout.includes('hero.ts') || explicit.stdout.includes('util'));
});

test('malformed config is ignored with a warning, not a crash', () => {
  const root = buildSampleRepo();
  w(root, 'vibe-pilot.config.json', '{ not valid json !!');

  const res = cli(['scan', root, '--json']);
  assert.equal(res.status, 0);
  assert.match(res.stderr, /warning: could not parse/);
  const parsed = JSON.parse(res.stdout) as { profile: string };
  assert.equal(parsed.profile, 'balanced');
});

test('context --no-write previews and default writes .context/', () => {
  const root = buildSampleRepo();

  const preview = cli(['context', root, '--no-write']);
  assert.equal(preview.status, 0);
  assert.ok(!fs.existsSync(path.join(root, '.context')));

  const written = cli(['context', root]);
  assert.equal(written.status, 0);
  assert.ok(fs.existsSync(path.join(root, '.context', 'PROJECT.md')));
  assert.match(written.stdout, /wrote/);
});

test('init writes config and appends .context/ to .gitignore', () => {
  const root = makeTmp();
  w(root, '.gitignore', 'node_modules/\n');

  const res = cli(['init', root]);
  assert.equal(res.status, 0);
  assert.ok(fs.existsSync(path.join(root, 'vibe-pilot.config.json')));
  assert.match(fs.readFileSync(path.join(root, '.gitignore'), 'utf8'), /\.context\//);

  // second init is a no-op
  const again = cli(['init', root]);
  assert.equal(again.status, 0);
  assert.match(again.stdout, /already exists/);
});
