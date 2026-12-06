# AGENTS.md — project memory

Concise orientation for AI agents (and humans) working on vibe-pilot. Verified
against the shipped code on 2026-12-06.

## Purpose

vibe-pilot is a local CLI + stdio MCP server that scans a repository, builds a
JS/TS + Python import graph, reads git hotspots, and emits a compact
`.context/` brief (PROJECT.md, tree.txt, files.json, manifest.json) so AI
coding assistants (Claude Code, Cursor, Windsurf) consume the repo without
ingesting it raw. Published as [`vibe-pilot`](https://www.npmjs.com/package/vibe-pilot) on npm.

## Architecture

Two thin interfaces over one pure engine — `src/core/` has zero MCP/CLI imports:

```
src/cli.ts        commander: scan | context | focus | init | mcp (stdio or --http)
src/mcp.ts        McpServer tool surface; buildServer() is transport-free for tests
src/http.ts       Streamable HTTP face: createMcpHandler + bearer auth + 4MB cap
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
npm pack        # prepack runs the build; files: dist, docs, README, CHANGELOG, LICENSE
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

- Official TypeScript SDK **v2**: `@modelcontextprotocol/server` ^2.4.0
  (runtime) + `@modelcontextprotocol/client` ^2.4.0 (devDependency, tests).
  The v2 line reached npm under NEW package names — `@modelcontextprotocol/sdk`
  (the v1 name) remains at 1.32.x and is maintained ≥6 months from 2026-07-27.
  The 2026-12-05 "no 2.x on the registry" conclusion watched only the old
  package name; corrected 2026-12-06.
- **Dual-era (verified 2026-12-06 by the stdio JSON-RPC smoke test and the
  in-memory round-trips):** the v2 SDK serves the 2026-07-28 stateless core
  natively AND answers the legacy 2025-era `initialize` handshake. stdio entry:
  `serveStdio(() => buildServer())` (legacy: 'serve' is the default); HTTP
  entry: `createMcpHandler(() => buildServer(), { legacy: 'stateless' })` from
  `src/http.ts`, served over node:http with a web-standard Request/Response
  bridge.
- `registerTool` with `z.object()` input/output schemas (the zod raw-shape
  overload still exists but is **deprecated** in v2 — don't add new ones) and
  `structuredContent` results. zod is ^4.2.0, imported via the `zod/v4`
  subpath exactly like the SDK itself.
- Deterministic tool order (spec SHOULD): `scan`, `get_context`,
  `focus`, `list_files`.
- **Tool names are frozen** (registry convention: near-impossible to rename
  post-adoption). The 0.2.x `vibe_pilot_scan` was renamed to `scan` in 0.3.1 —
  the one deliberate rename, done at 0.x before anyone depends on it; do not
  rename again.
- No deprecated MCP features: no Roots (workspace passed as tool args/config),
  no Sampling (engine is deterministic, zero LLM calls), no Logging (stderr
  diagnostics instead), no Tasks extension (tools are synchronous and bounded).
- Write safety: `get_context` previews by default; `write: true` writes through
  `writeArtifacts()` in `context.ts` — the single choke point. It rejects output
  dirs that escape the repo root, point at the root itself, sit under `.git`,
  or resolve through a symlink (pre-lstat + post-mkdir realpath checks);
  `tests/security.test.ts` covers each case. The SDK converts input-validation
  failures into `isError` results with actionable messages — tests assert this.
- Tool result text truncates at 24k chars; stderr for diagnostics (stdout is
  the JSON-RPC stream).
- **Remote face (0.4.0)**: `vibe-pilot mcp --http` — loopback bind by default;
  a non-loopback bind without `--token`/`VIBE_PILOT_TOKEN` is refused in the
  CLI; bearer comparison is constant-time; request bodies capped at 4MB;
  auth failures answer 401 + `WWW-Authenticate: Bearer`.

## Security constraints

- The brief is **metadata-only** — never embed file contents. This is the core
  secret-leakage defense; tests plant secrets and assert non-leakage.
- No network calls in the engine. No shell. Only `git log` with fixed argv via `execFileSync`.
  The one network listener is the opt-in HTTP MCP face (`src/http.ts`).
- Symlinked directories are not followed. Paths stay inside the scan root.
- MCP roots are validated (exists + is directory) before scanning.
- Repo-derived text in briefs is labeled "data, not instructions".

## Benchmark policy

- README benchmark numbers come from `scripts/benchmark.mjs` (clone/run/report
  subcommands, shallow clones, balanced profile, single run). **Never hand-edit
  the table** — regenerate it. The 0.2.1 table was fabricated estimates dressed
  as measurements; that must not happen again.
- Token counts in the table are the documented `bytes/4` / `bytes/3`
  heuristics, and the README says so.

## Dependencies (keep the tree tiny)

Runtime: `@modelcontextprotocol/server`, `commander`, `zod`. Dev:
`@modelcontextprotocol/client`, `typescript`, `@types/node`. Nothing else on purpose.

## Troubleshooting

- `hot files: 0` — a file needs >= 2 commits in the window to qualify (HOT_MIN_COMMITS).
- A file you expect is missing from the brief — check its class vs the profile's
  `classes` list, oversize flag, and gitignore rules (scan keeps classified
  files; the brief filters them).
- `dist-test` files flagged cold — build output inside the repo; run scans from
  a clean checkout or gitignore build dirs.
- MCP client gets `Input validation error` results — check tool args against the
  schemas in `src/mcp.ts`; optional args must still match their types.
- `mcp --http` returns 401 — pass `--token <t>` on both server and client
  (`Authorization: Bearer <t>`); non-loopback binds refuse to start without a
  token by design.

## Protocol baseline (re-verified 2026-12-06)

- Current spec: 2026-07-28 (stateless core, `server/discover`, handles instead
  of sessions, MRTR, cacheable lists; Roots/Sampling/Logging deprecated).
- SDK: `@modelcontextprotocol/server` 2.4.0 (v2 line, npm-latest under the NEW
  package names since ~2026-10-23; the old `@modelcontextprotocol/sdk` name
  stays on 1.32.x); TS Tier-1, dual-era wire (modern + legacy initialize);
  zod ^4.2.0 via `zod/v4`.
- Re-verify against <https://modelcontextprotocol.io/specification/2026-07-28/changelog>
  before making protocol-level changes.
