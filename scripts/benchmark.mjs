#!/usr/bin/env node
/**
 * vibe-pilot benchmark — measures real numbers on real repositories.
 *
 * The README benchmark table is generated from this script's output. It
 * exists so the claim "measured, not estimated" is verifiable: anyone can
 * rerun it and check. Do not hand-edit numbers in the README; rerun this.
 *
 * What it does, per repo: shallow `git clone --depth 1`, then the full
 * pipeline via the built CLI (`context --no-write --json`): scan (gitignore +
 * classification) -> `git log` hotspot pass -> JS/TS + Python import graph ->
 * brief assembly under the `balanced` profile budget. No file writes.
 *
 * Subcommands:
 *   clone  [--workdir DIR] [--only owner1/repo1,owner2/repo2]
 *          shallow-clone the repo list into DIR (4 in parallel, 7-minute
 *          per-repo budget; existing clones are reused)
 *   run    [--workdir DIR] [--results FILE]
 *          measure every cloned repo in DIR, merge into the results file
 *          (default: <workdir>/results.json), print the markdown table
 *   report [--results FILE]
 *          print the markdown table from a saved results file
 *
 * Common flags: --workdir DIR  (default: $TMPDIR/vp-bench)
 *
 * Methodology notes that matter when reading the table:
 *   - shallow clones (depth 1): the git-log hotspot pass sees one commit, so
 *     timing includes the git call but hotspot counts are minimal;
 *   - "time" is engine pipeline ms (scan + graph + hot + brief build),
 *     not wall-clock of a cold npm/npx start;
 *   - single run per repo; machine class and date are printed with results;
 *   - token counts are the documented bytes/4 and bytes/3 heuristics, i.e.
 *     estimates of what an agent would ingest, not tokenizer output.
 */

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** The fixed repo list — same set every run so numbers stay comparable. */
export const REPOS = [
  'expressjs/express',
  'axios/axios',
  'lodash/lodash',
  'psf/requests',
  'tailwindlabs/tailwindcss',
  'vuejs/core',
  'vitejs/vite',
  'modelcontextprotocol/servers',
  'facebook/react',
  'django/django',
  'fastapi/fastapi',
  'langchain-ai/langchain',
  'scikit-learn/scikit-learn',
  'ant-design/ant-design',
  'prisma/prisma',
  'langfuse/langfuse',
  'electron/electron',
  'huggingface/transformers',
  'angular/angular',
  'vercel/next.js',
  'microsoft/vscode',
];

const CONCURRENCY = 4;
const CLONE_TIMEOUT_S = 420;
const VALUE_FLAGS = new Set(['workdir', 'results', 'only']);
const BOOL_FLAGS = new Set(['help', 'h']);

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === undefined) break;
    if (a.startsWith('--')) {
      const name = a.slice(2);
      if (BOOL_FLAGS.has(name)) flags[name] = true;
      else if (VALUE_FLAGS.has(name)) flags[name] = argv[++i];
      else { console.error(`unknown flag: ${a}`); process.exitCode = 1; }
    } else positional.push(a);
  }
  return { positional, flags };
}

const { positional, flags } = parseArgs(process.argv.slice(2));
const [cmd] = positional;
const workdirDefault = path.join(os.tmpdir(), 'vp-bench');
const workdir = flags.workdir ?? workdirDefault;
const resultsFile = flags.results ?? path.join(workdir, 'results.json');

const dirNameFor = (repo) => repo.replace('/', '__');

/* --------------------------- clone --------------------------- */

async function cloneOne(repo) {
  const dir = path.join(workdir, dirNameFor(repo));
  if (fs.existsSync(path.join(dir, '.git'))) return { repo, ok: true, cached: true };
  const t0 = Date.now();
  const ok = await new Promise((resolve) => {
    const child = spawn(
      'git',
      ['clone', '--depth', '1', '--single-branch', '--no-tags', '--quiet',
        `https://github.com/${repo}.git`, dir],
      { stdio: 'ignore' },
    );
    const timer = setTimeout(() => child.kill('SIGKILL'), CLONE_TIMEOUT_S * 1000);
    child.on('error', () => { clearTimeout(timer); resolve(false); });
    child.on('exit', (code) => { clearTimeout(timer); resolve(code === 0); });
  });
  return { repo, ok, seconds: Math.round((Date.now() - t0) / 1000) };
}

async function cloneAll(list) {
  fs.mkdirSync(workdir, { recursive: true });
  const queue = [...list];
  const done = [];
  const worker = async () => {
    while (queue.length) {
      const repo = queue.shift();
      const res = await cloneOne(repo);
      done.push(res);
      console.error(
        res.cached ? `cached: ${repo}` : `${res.ok ? 'cloned' : 'FAILED'}: ${repo}${res.ok ? ` (${res.seconds}s)` : ''}`,
      );
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  const okCount = done.filter((d) => d.ok).length;
  console.log(`cloned ${okCount}/${done.length} into ${workdir}`);
  for (const d of done.filter((x) => !x.ok)) console.log(`  FAILED: ${d.repo}`);
}

/* ---------------------------- run ---------------------------- */

function loadResults(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return { machine: '', date: '', runs: {} };
  }
}

function measureOne(dir) {
  const out = spawnSync(
    process.execPath,
    [path.resolve('dist/cli.js'), 'context', dir, '--no-write', '--json'],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 10 * 60 * 1000 },
  );
  if (out.status !== 0 || !out.stdout.trim()) {
    return { error: (out.stderr || `exit ${out.status}`).slice(0, 300) };
  }
  const s = JSON.parse(out.stdout).stats;
  return {
    files: s.rawFiles,
    rawTokens: s.rawTokens,
    briefTokens: s.briefTokens,
    reductionPct: s.reductionPct,
    ms: s.totalMs,
    entries: s.entries,
    edges: s.edges,
  };
}

/* --------------------------- report -------------------------- */

const fmt = (n) =>
  n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : `${n}`;
const pct = (raw, brief) => (raw ? Math.round((1 - brief / raw) * 1000) / 10 : 0);

function printTable(results) {
  const rows = Object.entries(results.runs).sort(
    (a, b) => (b[1].rawTokens ?? 0) - (a[1].rawTokens ?? 0),
  );
  const lines = [
    `machine: ${results.machine || 'unknown'} — date: ${results.date || 'unknown'}`,
    '',
    '| repo | files | raw tokens | brief tokens | reduction | time |',
    '| --- | ---: | ---: | ---: | ---: | ---: |',
  ];
  let files = 0;
  let raw = 0;
  let brief = 0;
  let msMin = Infinity;
  let msMax = 0;
  let okRows = 0;
  for (const [repo, m] of rows) {
    if (m.error) {
      lines.push(`| [${repo}](https://github.com/${repo}) | — | — | — | failed | — |`);
      continue;
    }
    files += m.files;
    raw += m.rawTokens;
    brief += m.briefTokens;
    msMin = Math.min(msMin, m.ms);
    msMax = Math.max(msMax, m.ms);
    okRows++;
    lines.push(
      `| [${repo}](https://github.com/${repo}) | ${m.files.toLocaleString('en-US')} | ` +
        `${fmt(m.rawTokens)} | ${fmt(m.briefTokens)} | −${m.reductionPct}% | ${m.ms}ms |`,
    );
  }
  if (okRows) {
    lines.push(
      `| **${okRows} repos total** | **${files.toLocaleString('en-US')}** | **${fmt(raw)}** | ` +
        `**${fmt(brief)}** | **−${pct(raw, brief)}%** | ${msMin}–${msMax}ms |`,
    );
  }
  lines.push('');
  return lines.join('\n');
}

/* ---------------------------- main --------------------------- */

function help() {
  console.log(
    [
      'vibe-pilot benchmark — real measurements on real repos',
      '',
      'usage:',
      '  node scripts/benchmark.mjs clone  [--workdir DIR] [--only owner/repo,...]',
      '  node scripts/benchmark.mjs run    [--workdir DIR] [--results FILE]',
      '  node scripts/benchmark.mjs report  [--results FILE]',
      '',
      `defaults: workdir=${workdirDefault}  results=<workdir>/results.json`,
    ].join('\n'),
  );
}

function main() {
  if (flags.help || flags.h || !cmd) {
    help();
    return;
  }
  if (cmd === 'clone') {
    const list = flags.only ? flags.only.split(',').map((s) => s.trim()) : REPOS;
    cloneAll(list).catch((err) => {
      console.error(err);
      process.exitCode = 1;
    });
    return;
  }
  if (cmd === 'run') {
    const results = loadResults(resultsFile);
    results.machine = `${os.type()} · ${os.cpus().length} cores · ${os.cpus()[0]?.model ?? 'cpu'} · Node ${process.version}`;
    results.date = new Date().toISOString().slice(0, 10);
    results.runs = results.runs ?? {};
    const dirs = fs
      .readdirSync(workdir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && d.name.includes('__'))
      .map((d) => d.name)
      .sort();
    if (!dirs.length) {
      console.error(`no cloned repos in ${workdir} — run the clone subcommand first`);
      process.exitCode = 1;
      return;
    }
    for (const d of dirs) {
      const repo = d.replace('__', '/');
      const m = measureOne(path.join(workdir, d));
      results.runs[repo] = m;
      console.error(
        `${repo}: ${m.error ? 'FAILED ' + m.error.slice(0, 80) : `${m.files} files, −${m.reductionPct}%, ${m.ms}ms`}`,
      );
    }
    fs.mkdirSync(path.dirname(resultsFile), { recursive: true });
    fs.writeFileSync(resultsFile, JSON.stringify(results, null, 2) + '\n');
    console.log(printTable(results));
    return;
  }
  if (cmd === 'report') {
    const results = loadResults(resultsFile);
    if (!Object.keys(results.runs ?? {}).length) {
      console.error(`no results in ${resultsFile}`);
      process.exitCode = 1;
      return;
    }
    console.log(printTable(results));
    return;
  }
  console.error(`unknown subcommand: ${cmd}`);
  help();
  process.exitCode = 1;
}

void main();
