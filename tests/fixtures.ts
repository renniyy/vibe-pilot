import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

export function makeTmp(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'vibe-pilot-test-'));
}

export function w(root: string, rel: string, content: string): string {
  const p = path.join(root, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
  return p;
}

export function gitRun(root: string, args: string[]): void {
  execFileSync('git', args, {
    cwd: root,
    maxBuffer: 16 * 1024 * 1024,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test Author',
      GIT_AUTHOR_EMAIL: 'author@example.com',
      GIT_COMMITTER_NAME: 'Test Author',
      GIT_COMMITTER_EMAIL: 'author@example.com',
    },
  });
}

/**
 * A deterministic sample repository:
 *
 * - JS/TS package with `main`/`bin` pointing at dist/ (src/ fallback applies)
 * - import chain: src/index.ts -> src/core/hero.ts -> src/core/util.ts
 * - src/cli.ts imports hero (entry via bin)
 * - src/orphan.ts reachable from nothing (dead-code candidate)
 * - Python app/ package with `from .helpers import go`
 * - .env with a fake secret, gitignored noise, nested .gitignore
 * - two git commits, the second touching src/core/hero.ts (hotspot)
 */
export function buildSampleRepo(): string {
  const root = makeTmp();

  w(
    root,
    'package.json',
    JSON.stringify(
      {
        name: 'fixture-app',
        version: '1.0.0',
        description: 'sample fixture repository',
        main: 'dist/index.js',
        bin: { fixture: 'dist/cli.js' },
        license: 'MIT',
        dependencies: { express: '^4.18.0' },
        scripts: { build: 'tsc', test: 'node --test' },
      },
      null,
      2,
    ),
  );

  w(root, 'src/index.ts', `import { hero } from './core/hero.js';\nexport const main = hero();\n`);
  w(root, 'src/cli.ts', `import { hero } from './core/hero.js';\nconsole.log(hero());\n`);
  w(
    root,
    'src/core/hero.ts',
    `import { util } from './util.js';\nexport const hero = () => util() + 1;\n`,
  );
  w(root, 'src/core/util.ts', `export const util = () => 41;\n`);
  w(root, 'src/orphan.ts', `export const orphan = true;\n`);
  w(root, 'tests/hero.test.ts', `import { hero } from '../src/core/hero.js';\nassert(hero());\n`);

  w(root, 'pyproject.toml', `[project]\nname = "fixture-app"\nversion = "1.0.0"\n`);
  w(root, 'app/__init__.py', `from . import helpers\n`);
  w(root, 'app/main.py', `from .helpers import go\nfrom app.helpers import go as go2\n`);
  w(root, 'app/helpers.py', `def go():\n    return 1\n`);

  w(root, '.env', 'SECRET_TOKEN=abc123hunter2\nDATABASE_URL=postgres://user:pass@localhost/db\n');
  w(root, '.gitignore', 'node_modules/\n*.log\n!keep.log\n');
  w(root, 'junk.log', 'noise\n');
  w(root, 'keep.log', 'kept because of negation\n');
  w(root, 'app.min.js', '//!min\n');
  w(root, 'node_modules/dep/index.js', 'module.exports = 1;\n');
  w(root, 'nested/.gitignore', 'ignored.txt\n');
  w(root, 'nested/ignored.txt', 'should be ignored\n');
  w(root, 'nested/fine.ts', `export const fine = 1;\n`);
  w(root, 'README.md', '# fixture app\nsample\n');

  gitRun(root, ['init', '-q']);
  gitRun(root, ['add', '-A']);
  gitRun(root, ['commit', '-q', '-m', 'initial fixture']);
  w(root, 'src/core/hero.ts', `import { util } from './util.js';\nexport const hero = () => util() + 2;\n`);
  gitRun(root, ['add', '-A']);
  gitRun(root, ['commit', '-q', '-m', 'touch hero']);

  return root;
}
