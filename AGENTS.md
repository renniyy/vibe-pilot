# AGENTS.md — project memory

Concise orientation for AI agents (and humans) working on vibe-pilot. Verified
against the shipped code on 2026-12-04.

## Purpose

vibe-pilot is a local CLI + stdio MCP server that scans a repository, builds a
JS/TS + Python import graph, reads git hotspots, and emits a compact
`.context/` brief (PROJECT.md, tree.txt, files.json, manifest.json) so AI
coding assistants (Claude Code, Cursor, Windsurf) consume the repo without
ingesting it raw. Published as [`vibe-pilot`](https://www.npmjs.com/package/vibe-pilot) on npm.

## Architecture

Two thin interfaces over one pure engine — `src/core/` has zero MCP/CLI imports:

```
src/cli.ts        commander: scan | context | focus | init | mcp
src/mcp.ts        McpServer + StdioServerTransport; buildServer() is transport-free for tests
src/index.ts      public API re-exports; src/version.ts is the single VERSION source
src/core/
  types.ts        7 file classes, 3 profiles, FileInfo/Scan/Graph/Hot/Focus/Engine types
  ignore.ts       gitignore parser (negation, dir-only, anchoring, **, char classes)
                  + BOILERPLATE_DIRS + GENERATED_FILE_PATTERNS
  scanner.ts      gitignore-aware walk; classifies files, estimates tokens, flags oversize
  graph.ts        JS/TS + Python import extraction/resolution: relative specs, tsconfig
                  paths aliases, workspace packages, package.json entries (main/exports/bin
                  with dist/->src/ fallback), reachability -> cold files
  hot.ts          git log hotspots (execFileSync, fixed argv, no shell); focus scoring
                  (matches 100, 1-hop neighbors 50); rankByFocus
  meta.ts         project metadata: languages, frameworks (dependency hints), pkg manager
  tokens.ts       chars/4 (code) vs chars/3 (dense) heuristic estimates
  context.ts       tierOf (entry/hot/focus=1, source=2, test=3, config/docs=4, other=5);
                  budget shrink loop; the 4 artifacts; write is opt-in via opts.write
  engine.ts       runEngine pipeline; needGraph/needHot switches for cheap listing calls
  report.ts       TTY-aware human report + renderJson
tests/            node:test suite; fixtures build a tmp repo (incl. planted secrets, git history)
```

## Commands

```bash
npm run build   # tsc -> dist/
npm test        # tsc (dist-test) + node --test dist-test/tests/*.test.js
npm pack        # prepack runs the build; files: dist, README, CHANGELOG, LICENSE
node dist/cli.js scan .      # dogfood
```

CI: GitHub Actions, Node 20 + 24 (`npm install && npm run build && npm test`).

## Conventions

- TypeScript strict, ESM (`"type": "module"`), NodeNext; imports use `.js` extensions.
- Engine is pure (no process I/O except explicit `git` in `hot.ts` and file reads in `scanner.ts`/`graph.ts`); MCP and CLI are thin adapters — keep it that way.
- Tests are self-contained: `tests/fixtures.ts` builds tmp repos; never commit fixtures.
- Bump version in `src/version.ts` **and** add a CHANGELOG entry — a test enforces the sync.
- Scan output is deterministic (per-directory sort, depth-first). Don't reorder without updating tests.

## MCP implementation decisions

- Official TypeScript SDK `@modelcontextprotocol/sdk` v1.32.x — the newest
  version published to npm (1.32.2, 2026-10-23; verified 2026-12-04 that no
  2.x is on the registry despite the SDK repo describing a v2 line).
- **Era status (verified by stdio JSON-RPC smoke test):** this SDK speaks the
  *legacy* era only — the `initialize` handshake (protocol versions
  2024-10-07..2025-11-25). The modern 2026-07-28 stateless core
  (`server/discover`, `_meta` envelope) is **not** implemented — a probe
  returns `-32601 Method not found`. All mainstream hosts (Claude Code,
  Cursor, Windsurf) still connect via initialize today; when the SDK v2 line
  reaches npm, upgrade and re-run the smoke test before claiming dual-era.
- `registerTool` with `inputSchema`/`outputSchema` (zod raw shapes) and
  `structuredContent` results (spec: structured tool output since 2025-06-18,
  JSON Schema 2020-12 keywords allowed in 2026-07-28).
- Deterministic tool order (spec SHOULD): `vibe_pilot_scan`, `get_context`,
  `focus`, `list_files`.
- No deprecated MCP features: no Roots (workspace passed as tool args/config),
  no Sampling (engine is deterministic, zero LLM calls), no Logging (stderr
  diagnostics instead), no Tasks extension (tools are synchronous and bounded).
- Write safety: `get_context` previews by default; `write: true` writes only
  `.context/`. The SDK converts input-validation failures into `isError`
  results with actionable messages — tests assert this.
- Tool result text truncates at 24k chars; stderr for diagnostics (stdout is
  the JSON-RPC stream).

## Security constraints

- The brief is **metadata-only** — never embed file contents. This is the core
  secret-leakage defense; tests plant secrets and assert non-leakage.
- No network calls. No shell. Only `git log` with fixed argv via `execFileSync`.
- Symlinked directories are not followed. Paths stay inside the scan root.
- MCP roots are validated (exists + is directory) before scanning.
- Repo-derived text in briefs is labeled "data, not instructions".

## Dependencies (keep the tree tiny)

Runtime: `@modelcontextprotocol/sdk`, `commander`, `zod`. Dev: `typescript`,
`@types/node`. Nothing else on purpose.

## Troubleshooting

- `hot files: 0` — a file needs >= 2 commits in the window to qualify (HOT_MIN_COMMITS).
- A file you expect is missing from the brief — check its class vs the profile's
  `classes` list, oversize flag, and gitignore rules (scan keeps classified
  files; the brief filters them).
- `dist-test` files flagged cold — build output inside the repo; run scans from
  a clean checkout or gitignore build dirs.
- MCP client gets `Input validation error` results — check tool args against the
  schemas in `src/mcp.ts`; optional args must still match their types.

## Protocol baseline (verified 2026-12-04)

- Current spec: 2026-07-28 (stateless core, `server/discover`, handles instead
  of sessions, MRTR, cacheable lists; Roots/Sampling/Logging deprecated).
- SDK: 1.32.2 (npm latest), TS Tier-1, dual-era.
- Re-verify against <https://modelcontextprotocol.io/specification/2026-07-28/changelog>
  before making protocol-level changes.
