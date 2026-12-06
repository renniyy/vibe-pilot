#!/usr/bin/env node
import { Command } from 'commander';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { runEngine } from './core/engine.js';
import { buildContext } from './core/context.js';
import { renderJson, renderScanReport } from './core/report.js';
import { PROFILES } from './core/types.js';
import type { ProfileName } from './core/types.js';
import { VERSION } from './version.js';

const program = new Command();
program
  .name('vibe-pilot')
  .description('Context optimizer for AI engineers — prune, focus, and brief your codebase before feeding it to an AI agent.')
  .version(VERSION);

interface VibeConfig {
  profile?: ProfileName;
  hotDays?: number;
  focus?: string | null;
}

/**
 * Read optional repo-level defaults from vibe-pilot.config.json (written by
 * `vibe-pilot init`). CLI flags always win. Malformed files are ignored with
 * a one-line warning on stderr.
 */
function readConfig(root: string): VibeConfig {
  const cfgPath = path.join(path.resolve(root), 'vibe-pilot.config.json');
  try {
    if (!fs.existsSync(cfgPath)) return {};
    const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as Record<string, unknown>;
    const cfg: VibeConfig = {};
    if (typeof raw.profile === 'string' && raw.profile in PROFILES)
      cfg.profile = raw.profile as ProfileName;
    if (typeof raw.hotDays === 'number' && Number.isInteger(raw.hotDays) && raw.hotDays > 0)
      cfg.hotDays = raw.hotDays;
    if (typeof raw.focus === 'string') cfg.focus = raw.focus;
    return cfg;
  } catch {
    process.stderr.write(`vibe-pilot: warning: could not parse ${cfgPath}, ignoring it\n`);
    return {};
  }
}

function parseProfile(value: string): ProfileName {
  if (!(value in PROFILES)) {
    throw new Error(`unknown profile "${value}" (expected: conservative | balanced | aggressive)`);
  }
  return value as ProfileName;
}

function parseIntArg(value: string, _dummy: unknown): number {
  const n = parseInt(value, 10);
  if (Number.isNaN(n)) throw new Error(`expected a number, got "${value}"`);
  return n;
}

program
  .command('scan')
  .description('scan a repository and print a token/cost report (read-only)')
  .argument('[root]', 'path to the repository (default: cwd)', '.')
  .option('--json', 'machine-readable JSON report')
  .option('-p, --profile <profile>', 'pruning profile: conservative | balanced | aggressive')
  .option('--hot-days <days>', 'hotspot window in days', parseIntArg)
  .action(async (root: string, opts: { json?: boolean; profile?: string; hotDays?: number }) => {
    const cfg = readConfig(root);
    const profile = parseProfile(opts.profile ?? cfg.profile ?? 'balanced');
    const r = runEngine(root, { profile, hotDays: opts.hotDays ?? cfg.hotDays });
    if (opts.json) {
      process.stdout.write(renderJson(r) + '\n');
    } else {
      process.stdout.write(renderScanReport(r));
    }
  });

program
  .command('focus')
  .description('rank files around a topic (matches + 1-hop import neighbors)')
  .argument('[query...]', 'focus terms, e.g. "scanner gitignore"')
  .option('--root <path>', 'path to the repository', '.')
  .option('--json', 'machine-readable JSON')
  .option('-p, --profile <profile>', 'pruning profile')
  .option('--limit <n>', 'max results', parseIntArg, 25)
  .action(async (query: string[], opts: { root: string; json?: boolean; profile?: string; limit: number }) => {
    const cfg = readConfig(opts.root);
    const terms = query.length ? query : cfg.focus?.split(/\s+/).filter(Boolean) ?? [];
    if (!terms.length) throw new Error('no focus terms given (and none found in vibe-pilot.config.json)');
    const profile = parseProfile(opts.profile ?? cfg.profile ?? 'balanced');
    const r = runEngine(opts.root, { profile, focus: terms });
    if (opts.json) {
      process.stdout.write(renderJson(r) + '\n');
    } else {
      const { rankByFocus } = await import('./core/hot.js');
      const ranked = rankByFocus(r.focus!, opts.limit);
      process.stdout.write(`\n  focus: ${terms.join(' ')} — ${ranked.length} files\n\n`);
      for (const { path: p, score } of ranked) {
        process.stdout.write(`  ${score === 100 ? '✦✦' : '✦ '} ${p}\n`);
      }
      process.stdout.write('\n');
    }
  });

program
  .command('context')
  .description('generate the .context/ briefing package for AI agents')
  .argument('[root]', 'path to the repository', '.')
  .option('--json', 'machine-readable JSON summary')
  .option('-p, --profile <profile>', 'pruning profile')
  .option('--focus <query>', 'focus terms to boost in the brief')
  .option('--hot-days <days>', 'hotspot window in days', parseIntArg)
  .option('--no-write', 'analyze without writing .context/ to disk')
  .option('--out <dir>', 'output directory (default: <root>/.context)')
  .action(
    async (
      root: string,
      opts: { json?: boolean; profile?: string; focus?: string; hotDays?: number; write: boolean; out?: string },
    ) => {
      const cfg = readConfig(root);
      const profile = parseProfile(opts.profile ?? cfg.profile ?? 'balanced');
      const focusStr = opts.focus ?? cfg.focus ?? null;
      const focus = focusStr ? focusStr.split(/\s+/).filter(Boolean) : undefined;
      const r = runEngine(root, {
        profile,
        hotDays: opts.hotDays ?? cfg.hotDays,
        focus,
      });
      const pkg = buildContext(r, { write: opts.write, outDir: opts.out });
      if (opts.json) {
        process.stdout.write(renderJson(r, pkg) + '\n');
      } else {
        process.stdout.write(renderScanReport(r, pkg));
      }
    },
  );

program
  .command('init')
  .description('write a vibe-pilot.config.json with default settings and add .context/ to .gitignore')
  .argument('[root]', 'path to the repository', '.')
  .action((root: string) => {
    const absRoot = path.resolve(root);
    const config = {
      profile: 'balanced',
      hotDays: 30,
      focus: null,
      $schema: 'https://raw.githubusercontent.com/renniyy/vibe-pilot/main/docs/config.schema.json',
    };
    const cfgPath = path.join(absRoot, 'vibe-pilot.config.json');
    if (fs.existsSync(cfgPath)) {
      process.stdout.write(`  vibe-pilot.config.json already exists — left untouched.\n`);
      return;
    }
    fs.writeFileSync(cfgPath, JSON.stringify(config, null, 2) + '\n');
    const giPath = path.join(absRoot, '.gitignore');
    if (fs.existsSync(giPath)) {
      const gi = fs.readFileSync(giPath, 'utf8');
      if (!/(^|\n)\.context\//.test(gi)) {
        fs.appendFileSync(giPath, `\n# vibe-pilot AI context brief (regenerated, do not commit)\n.context/\n`);
      }
    }
    process.stdout.write(
      `  ✓ wrote ${cfgPath}\n  ✓ .context/ added to .gitignore\n\n  run "vibe-pilot context" to generate your first brief.\n`,
    );
  });

program
  .command('mcp')
  .description('start the vibe-pilot MCP server (stdio transport, or --http for a remote endpoint)')
  .option('--http', 'serve over Streamable HTTP (spec 2026-07-28) instead of stdio')
  .option('--port <n>', 'HTTP port', parseIntArg, 3000)
  .option(
    '--host <h>',
    'HTTP host to bind. Loopback by default; binding a non-loopback host requires --token',
    '127.0.0.1',
  )
  .option('--endpoint-path <p>', 'endpoint path (default /mcp)', '/mcp')
  .option(
    '--token <t>',
    'bearer token required on every HTTP request (or set VIBE_PILOT_TOKEN)',
    undefined,
  )
  .action(
    async (opts: { http?: boolean; port: number; host: string; endpointPath: string; token?: string }) => {
      if (opts.http) {
        const { startHttpServer } = await import('./http.js');
        const token = opts.token ?? process.env.VIBE_PILOT_TOKEN;
        const loopback = /^(127\.|::1$|localhost$)/.test(opts.host);
        if (!loopback && !token) {
          process.stderr.write(
            `vibe-pilot: refusing to bind ${opts.host} without a bearer token — pass --token <t> or set VIBE_PILOT_TOKEN (or bind a loopback host)\n`,
          );
          process.exitCode = 1;
          return;
        }
        await startHttpServer({
          port: opts.port,
          host: opts.host,
          endpointPath: opts.endpointPath ?? '/mcp',
          token,
        });
      } else {
        const { startMcpServer } = await import('./mcp.js');
        await startMcpServer();
      }
    },
  );

program.parseAsync(process.argv).catch((err: Error) => {
  process.stderr.write(`vibe-pilot: ${err.message}\n`);
  process.exitCode = 1;
});
