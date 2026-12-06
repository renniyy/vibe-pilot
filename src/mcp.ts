import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { z } from 'zod/v4';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { runEngine } from './core/engine.js';
import { buildContext } from './core/context.js';
import { rankByFocus } from './core/hot.js';
import { VERSION } from './version.js';
import type { FileClass } from './core/types.js';

const MAX_RESULT_CHARS = 24_000;

function truncate(text: string): string {
  if (text.length <= MAX_RESULT_CHARS) return text;
  const cut = text.length - MAX_RESULT_CHARS;
  return `${text.slice(0, MAX_RESULT_CHARS)}\n…[truncated ${cut} chars — rerun with a narrower root, focus, or class filter]`;
}

function diag(msg: string): void {
  // stdout is reserved for the JSON-RPC stream: diagnostics go to stderr.
  process.stderr.write(`[vibe-pilot] ${msg}\n`);
}

function resolveRoot(input?: string): string {
  const abs = input ? path.resolve(process.cwd(), input) : process.cwd();
  let st: fs.Stats;
  try {
    st = fs.statSync(abs);
  } catch {
    throw new Error(`root path does not exist: ${abs}`);
  }
  if (!st.isDirectory()) throw new Error(`root path is not a directory: ${abs}`);
  return abs;
}

function ok(text: string, structured: Record<string, unknown>) {
  return {
    content: [{ type: 'text' as const, text: truncate(text) }],
    structuredContent: structured,
  };
}

function fail(message: string) {
  return {
    isError: true,
    content: [{ type: 'text' as const, text: truncate(`error: ${message}`) }],
  };
}

const profileEnum = z
  .enum(['conservative', 'balanced', 'aggressive'])
  .optional()
  .describe('Pruning profile. Default: balanced.');

const hotDaysArg = z
  .number()
  .int()
  .positive()
  .max(3650)
  .optional()
  .describe('Hotspot window in days. Default: profile value.');

/**
 * Build the vibe-pilot MCP server with all tools registered but not yet
 * connected to a transport. Exported so tests and alternative hosts can
 * mount the same tool surface on any transport.
 */
export function buildServer(): McpServer {
  const server = new McpServer({ name: 'vibe-pilot', version: VERSION });

  server.registerTool(
    'scan',
    {
      title: 'Scan repository',
      description:
        'Scan a repository and report file classes, token cost, entry points, import-graph stats, git hotspots and cold (dead-code) files. Read-only; nothing is written. Token estimates are chars/4 (code) / chars/3 (dense formats) heuristics, not tokenizer output.',
      inputSchema: z.object({
        root: z
          .string()
          .optional()
          .describe('Repo path (absolute or relative to the server cwd). Defaults to cwd.'),
        profile: profileEnum,
        hot_days: hotDaysArg,
      }),
      outputSchema: z.object({
        root: z.string(),
        profile: z.string(),
        files: z.number(),
        rawTokens: z.number(),
        entries: z.array(z.string()),
        edges: z.number(),
        hotFiles: z.number(),
        coldFiles: z.number(),
        classes: z.array(
          z.object({
            class: z.enum(['source', 'test', 'config', 'docs', 'assets', 'generated', 'data']),
            files: z.number(),
            tokens: z.number(),
          }),
        ),
        scanMs: z.number(),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ root, profile, hot_days }) => {
      try {
        const r = runEngine(resolveRoot(root), { profile, hotDays: hot_days });
        const by = new Map<FileClass, { files: number; tokens: number }>();
        for (const f of r.scan.files) {
          const e = by.get(f.class) ?? { files: 0, tokens: 0 };
          e.files++;
          e.tokens += f.tokens;
          by.set(f.class, e);
        }
        const text = [
          `# vibe-pilot scan — ${r.meta.name} (profile: ${r.profile})`,
          '',
          `- files: ${r.scan.files.length} (raw tokens ${r.stats.rawTokens})`,
          `- entries: ${r.stats.entries} · import edges: ${r.stats.edges}`,
          `- hot files (last ${r.hot.hotDays}d): ${r.stats.hotFiles}`,
          `- cold files (unreachable from entries): ${r.stats.coldFiles}`,
          `- scan time: ${r.scan.ms}ms`,
          '',
          '## class breakdown',
          ...[...by.entries()].map(([k, v]) => `- ${k}: ${v.files} files, ~${v.tokens} tokens`),
          '',
          '## entries',
          ...(r.graph.entries.slice(0, 20).map((e) => `- ${e}`).length
            ? r.graph.entries.slice(0, 20).map((e) => `- ${e}`)
            : ['- (none detected)']),
          '',
          r.graph.cold.length
            ? `## cold files (top 20)\n${r.graph.cold.slice(0, 20).map((c) => `- ${c}`).join('\n')}`
            : '',
        ]
          .filter(Boolean)
          .join('\n');
        diag(`scan ok: ${r.scan.files.length} files in ${r.scan.ms}ms`);
        return ok(
          text,
          {
            root: r.root,
            profile: r.profile,
            files: r.scan.files.length,
            rawTokens: r.stats.rawTokens,
            entries: r.graph.entries.slice(0, 20),
            edges: r.stats.edges,
            hotFiles: r.stats.hotFiles,
            coldFiles: r.stats.coldFiles,
            classes: [...by.entries()].map(([cls, v]) => ({
              class: cls,
              files: v.files,
              tokens: v.tokens,
            })),
            scanMs: r.scan.ms,
          },
        );
      } catch (err) {
        diag(`scan failed: ${(err as Error).message}`);
        return fail((err as Error).message);
      }
    },
  );

  server.registerTool(
    'get_context',
    {
      title: 'Generate .context brief',
      description:
        'Build the focused .context/ briefing package (PROJECT.md, tree.txt, files.json, manifest.json) for a repository and return PROJECT.md plus key stats. Read-only by default: nothing is written unless write=true is passed, which creates or refreshes the four artifacts. The output directory (default <root>/.context) must resolve inside the repository root and is never followed through symlinks. Token estimates are chars/4 (code) or chars/3 (dense formats) heuristics, not tokenizer output.',
      inputSchema: z.object({
        root: z.string().optional().describe('Repo path. Defaults to cwd.'),
        profile: profileEnum,
        focus: z.string().optional().describe('Focus terms, e.g. "auth token refresh".'),
        hot_days: hotDaysArg,
        write: z
          .boolean()
          .optional()
          .describe('Write the .context/ directory into the repository. Default: false (preview only).'),
        out_dir: z
          .string()
          .optional()
          .describe('Output directory (absolute, or relative to the repo root). Default: <root>/.context. Must resolve inside the repo root; symlinked targets are rejected. Only used when write=true.'),
      }),
      outputSchema: z.object({
        root: z.string(),
        profile: z.string(),
        written: z.boolean(),
        dir: z.string(),
        artifacts: z.array(z.object({ name: z.string(), bytes: z.number(), tokens: z.number() })),
        briefTokens: z.number(),
        rawTokens: z.number(),
        reductionPct: z.number(),
        focus: z.array(z.string()).nullable(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ root, profile, focus, hot_days, write, out_dir }) => {
      try {
        const terms = focus ? focus.split(/\s+/).filter(Boolean) : undefined;
        const r = runEngine(resolveRoot(root), { profile, focus: terms, hotDays: hot_days });
        const absRoot = r.root;
        const outDir = out_dir ? path.resolve(absRoot, out_dir) : undefined;
        const pkg = buildContext(r, { write: write === true, outDir });
        const text = [
          `# .context package — ${r.meta.name} (profile ${r.profile})`,
          '',
          `raw ${r.stats.rawTokens} tok → brief ${r.stats.briefTokens} tok (−${r.stats.reductionPct}%)${pkg.written ? ` · written to ${pkg.dir}` : ' · preview only (pass write=true to write .context/)'}`,
          '',
          ...pkg.artifacts.filter((a) => a.name === 'PROJECT.md').map((a) => a.content),
          '',
          `--- tree.txt excerpt (${Math.min(60, pkg.treeLines)} of ${pkg.treeLines} lines) ---`,
          ...pkg.artifacts.find((a) => a.name === 'tree.txt')!.content.split('\n').slice(0, 60),
        ].join('\n');
        diag(`context ok: ${r.stats.briefTokens} brief tokens (−${r.stats.reductionPct}%)`);
        return ok(text, {
          root: r.root,
          profile: r.profile,
          written: pkg.written,
          dir: pkg.dir,
          artifacts: pkg.artifacts.map((a) => ({ name: a.name, bytes: a.bytes, tokens: a.tokens })),
          briefTokens: r.stats.briefTokens,
          rawTokens: r.stats.rawTokens,
          reductionPct: r.stats.reductionPct,
          focus: r.focus?.terms ?? null,
        });
      } catch (err) {
        diag(`context failed: ${(err as Error).message}`);
        return fail((err as Error).message);
      }
    },
  );

  server.registerTool(
    'focus',
    {
      title: 'Rank files around a topic',
      description:
        'Rank repository files around a topic: path matches score 100, one-hop import-graph neighbors inherit half (50). Read-only; runs the import graph but no git analysis.',
      inputSchema: z.object({
        root: z.string().optional().describe('Repo path. Defaults to cwd.'),
        query: z.string().describe('Topic terms, e.g. "scanner gitignore".'),
        limit: z.number().int().positive().max(500).optional().describe('Max results. Default: 25.'),
      }),
      outputSchema: z.object({
        terms: z.array(z.string()),
        results: z.array(z.object({ path: z.string(), score: z.number() })),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ root, query, limit }) => {
      try {
        const terms = query.split(/\s+/).filter(Boolean);
        const r = runEngine(resolveRoot(root), { focus: terms, needHot: false });
        const ranked = rankByFocus(r.focus!, limit ?? 25);
        const text = [
          `focus: ${terms.join(' ')} — ${ranked.length} files`,
          '',
          ...ranked.map(({ path, score }) => `${score === 100 ? '✦✦' : '✦ '} ${path} (${score})`),
        ].join('\n');
        diag(`focus ok: ${ranked.length} matches for "${query}"`);
        return ok(text, { terms, results: ranked });
      } catch (err) {
        diag(`focus failed: ${(err as Error).message}`);
        return fail((err as Error).message);
      }
    },
  );

  server.registerTool(
    'list_files',
    {
      title: 'List repository files',
      description:
        'List repository files with class and token estimates, optionally filtered by vibe-pilot class: source | test | config | docs | assets | generated | data. Read-only, gitignore-aware, capped at a limit (default 200).',
      inputSchema: z.object({
        root: z.string().optional().describe('Repo path. Defaults to cwd.'),
        class: z
          .enum(['source', 'test', 'config', 'docs', 'assets', 'generated', 'data'])
          .optional()
          .describe('Filter to one file class.'),
        limit: z.number().int().positive().max(5000).optional().describe('Max results. Default: 200.'),
      }),
      outputSchema: z.object({
        total: z.number(),
        shown: z.number(),
        classFilter: z.string().nullable(),
        files: z.array(
          z.object({
            path: z.string(),
            class: z.string(),
            tokens: z.number(),
            oversize: z.boolean(),
          }),
        ),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ root, class: fileClass, limit }) => {
      try {
        const r = runEngine(resolveRoot(root), { needGraph: false, needHot: false });
        const filtered = fileClass ? r.scan.files.filter((f) => f.class === fileClass) : r.scan.files;
        const cap = limit ?? 200;
        const shown = filtered.slice(0, cap);
        const lines = shown.map((f) => `- ${f.path} (${f.class}, ${f.tokens} tok${f.oversize ? ', oversize' : ''})`);
        const text = [
          `${filtered.length} files${fileClass ? ` in class "${fileClass}"` : ''}${filtered.length > cap ? ` (showing ${cap})` : ''}`,
          '',
          ...lines,
          filtered.length > cap ? `… +${filtered.length - cap} more` : '',
        ]
          .filter(Boolean)
          .join('\n');
        diag(`list_files ok: ${filtered.length} files`);
        return ok(text, {
          total: filtered.length,
          shown: shown.length,
          classFilter: fileClass ?? null,
          files: shown.map((f) => ({
            path: f.path,
            class: f.class,
            tokens: f.tokens,
            oversize: f.oversize,
          })),
        });
      } catch (err) {
        diag(`list_files failed: ${(err as Error).message}`);
        return fail((err as Error).message);
      }
    },
  );

  return server;
}

/**
 * Start the MCP server on stdio. `serveStdio` serves both protocol eras:
 * modern 2026-07-28 stateless traffic per request, and legacy 2025-era
 * initialize handshakes (still what several hosts speak) pinned per
 * connection. A fresh server instance is built per connection via the
 * factory, matching the stateless-core model.
 */
export async function startMcpServer(): Promise<void> {
  diag(`vibe-pilot MCP server v${VERSION} starting on stdio (dual-era: 2026-07-28 + legacy initialize)`);
  serveStdio(() => buildServer(), {
    onerror: (error) => diag(`stdio error: ${error.message}`),
  });
  diag('ready');
}
