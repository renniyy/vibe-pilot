# Changelog

All notable changes to vibe-pilot are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project
adheres to [Semantic Versioning](https://semver.org/).

## [0.4.0] — 2026-12-06

### Changed

- **Migrated to the official v2 TypeScript SDK** — `@modelcontextprotocol/server`
  2.4.0 replaces `@modelcontextprotocol/sdk` 1.32.2 (the v1 package name, which
  stays on 1.32.x). The v2 line reached npm under new package names
  (`@modelcontextprotocol/server` + `@modelcontextprotocol/client`); the
  2026-12-05 "no 2.x on the registry" check had watched the old name only.
  The server now serves the 2026-07-28 stateless core natively (per-request
  construction, `server/discover`) **and still answers the legacy
  `initialize` handshake** every current host sends — both eras are proven by
  the stdio JSON-RPC smoke test and the in-memory protocol round-trips. Tool
  schemas moved from the deprecated zod raw-shape form to `z.object()`
  (zod bumped to ^4.2.0; imported via the `zod/v4` subpath, matching the SDK).
- **Node >= 20 required** (the v2 SDK floor; matches the existing CI matrix
  of Node 20/24).

### Added

- **Streamable HTTP remote transport** — `vibe-pilot mcp --http` serves the
  same four tools on a web-standard endpoint (default
  `http://127.0.0.1:3000/mcp`), both protocol eras on the wire. Optional
  bearer-token auth (`--token <t>` or `VIBE_PILOT_TOKEN`): constant-time
  comparison, 401 with `WWW-Authenticate: Bearer` on failure, and binding a
  non-loopback host without a token is refused by the CLI. Request bodies are
  capped at 4MB. Unlocks the remote-only directories tracked in PUBLISHING.md.
- **HTTP integration tests**: real MCP client round-trip over the endpoint,
  401 gating with the challenge header, and the non-loopback-without-token
  refusal (3 new tests; suite now 53 tests in 9 suites).

## [0.3.1] — 2026-12-06

### Version note

- Ships as **0.3.1**, not 0.3.0: the 0.3.0 version string was used by the
  November pre-release series that was later retired on the npm registry, and
  the registry permanently blocks republishing a retired version string
  (`Cannot publish over previously published version`). The changes below are
  the ones written for 0.3.0 on 2026-12-05, unchanged.

### Security

- **`out_dir` write containment is now enforced in code, not just documented.**
  `buildContext()` (the single write choke point used by both the CLI `--out`
  and the MCP `get_context` `out_dir` argument) rejects output directories
  that escape the repository root, point at the repo root itself, live under
  `.git`, or are reached through a symlink — before a single byte is written.
  Previously an `out_dir` like `../../elsewhere` or an absolute path outside
  the repo would have been honored, contradicting the documented
  "writes only inside the repo" guarantee. New regression tests in
  `tests/security.test.ts` cover traversal, absolute-path, `.git`,
  symlink-redirection and root-itself cases.
- A post-`mkdir` `realpath` check catches symlinked path *segments*
  (e.g. `out_dir` = `link/.context` where `link` points outside the repo).

### Breaking (MCP tool surface)

- **`vibe_pilot_scan` renamed to `scan`.** One of the four tools carried a
  redundant server prefix while the other three did not; hosts already
  namespace tools by server, so the prefix bought nothing. Renamed now, at
  0.x, because tool names are effectively permanent once hosts and users
  depend on them. The set is now `scan`, `get_context`, `focus`,
  `list_files`. If you scripted against `vibe_pilot_scan`, rename the call.
- `scan` now advertises `idempotentHint: true` (it is read-only and
  retry-safe; the previous `false` was wrong).

### Changed

- **The README benchmark table now reports real, reproducible measurements.**
  The 0.2.1 table presented estimated numbers as measured results with no
  script or data behind them. It is replaced by `scripts/benchmark.mjs`
  (committed) plus numbers actually produced by that script on shallow
  clones, with the measurement date and machine class stated. Rerun it with
  `node scripts/benchmark.mjs --help`.
- `docs/` (config schema, demo graphic) now ships in the npm tarball so the
  README's relative links resolve in the published package, not just on GitHub.

## [0.2.2] — 2026-12-04

### Added

- **MCP Registry metadata**: `server.json` at the repo root, written against
  the official 2025-12-11 registry schema requirements (verified by fetching
  it): reverse-DNS name `io.github.renniyy/vibe-pilot`, description capped at
  100 chars, exact versions (ranges are rejected), npm package entry with
  camelCase `registryType` + `identifier` + required `transport`.
  `package.json` gained `mcpName` matching it. `tests/launch.test.ts`
  enforces all of this so a registry-incompatible state cannot ship.
- **`glama.json`** (Glama directory) and **`Dockerfile`** + `.dockerignore`
  (Glama one-click host, Docker MCP Catalog): multi-stage build, non-root
  user, stdio entrypoint.
- **Publish workflow**: `.github/workflows/publish.yml` publishes to npm on
  `v*` tags — install, build, test, then `npm publish --access public
  --provenance` with the `NPM_TOKEN` secret. No credentials in the tree
  (`.npmrc` references `${NPM_TOKEN}` only).
- **`PUBLISHING.md`**: the launch runbook — release procedure, MCP Registry
  submission, directory tracker, review-pack requirements, launch copy,
  30-day plan, and an honest baseline for expectations.
- **README**: host configs for VS Code and Cline alongside Claude Code,
  Cursor, Windsurf; spec-era status (2026-07-28 target era, initialize-era
  wire today, Inspector 2.17.0); demo graphic above the fold.

### Changed

- **Tool descriptions describe, never instruct** (registry/host convention):
  the instructive "use this first…" sentences were removed from
  `vibe_pilot_scan` and `focus`; `openWorldHint: false` is now set
  deliberately on all four tools.
- **SDK pin tightened**: `@modelcontextprotocol/sdk` `^1.32.2` → `~1.32.2`.
  The upper bound is deliberate — a 2.x on npm (stateless-core era) must be
  an explicit, smoke-tested upgrade, not a drive-by.

## [0.2.1] — 2026-12-04

### Changed

- **MCP `get_context` is now safe-by-default**: it previews (returns the brief
  and stats) without writing anything. Pass `write: true` to create or
  refresh the `.context/` directory. New optional `out_dir` argument.
- **Structured tool output**: all four MCP tools now declare JSON schemas
  (`outputSchema`) and return validated `structuredContent` alongside the
  human/agent-readable text, per the MCP structured-output feature
  (spec 2025-06-18+, still current in 2026-07-28). Tool argument schemas are
  also stricter (`hot_days` capped at 3650, `limit` caps added).
- **Tool descriptions** rewritten to state when to use each tool, what it
  returns, constraints (token estimation method, write behavior), and which
  tool to call next.
- **`list_files` and `focus` no longer run git or import-graph analysis** when
  they don't need it (`runEngine` gained `needGraph`/`needHot` options) —
  faster responses on large repos. `focus` implies the graph (neighbors).
- **Version string centralized** in `src/version.ts` (was previously
  hardcoded in four places); `package.json`, CHANGELOG and all artifacts are
  now kept in sync by a test.

### Added

- **`vibe-pilot.config.json` is actually read now**: `profile`, `hotDays` and
  `focus` keys act as defaults for `scan`, `focus` and `context`; CLI flags
  win; malformed files are ignored with a warning. JSON schema published at
  `docs/config.schema.json`.
- **Prompt-injection hardening**: `PROJECT.md` labels repo-derived metadata as
  data, not instructions (the brief embeds no file contents by design).
- **Test suite**: 43 tests in 7 suites — engine units, gitignore semantics,
  import-graph and Python resolution, hotspots, context budget, MCP
  protocol round-trips over in-memory transport (schema validation, safe
  writes, error actionability), and security tests (secret non-leakage,
  symlink non-following, root confinement).
- **Root validation on the MCP surface**: nonexistent or non-directory roots
  return an actionable error instead of an empty scan.
- **CI workflow** (GitHub Actions, Node 20/24) and this changelog entry.

### Fixed

- `entryFromExports` handled string-valued `exports["."]` correctly again
  (regression introduced while porting; caught by the fidelity diff against
  the published 0.1.4 build).
- Empty `entries` now render `(none detected)` in the scan report instead of
  an empty section (dead `||` branch that never fired).
- `vibe-pilot focus` with no terms now falls back to `focus` from the config
  file instead of erroring.

### Removed

- `npm run bench` script and demo asset links from the README (the benchmark
  harness and GIFs were never part of the published tarball; the 21-repo
  numbers stay in the README table).

## [0.1.4] — 2026-11-14

First public release. Version numbers 0.1.1–0.1.3 were previously published and
retired on the npm registry, so the first release ships as 0.1.4.

### Added

- **CLI** (`vibe-pilot`): `scan`, `context`, `focus`, `init`, `mcp` commands with
  `--json`, `--profile`, `--focus`, `--hot-days`, `--no-write`, `--out` options.
- **Scanner**: gitignore-aware traversal (nested `.gitignore` support with
  negation, dir-only and anchored patterns), built-in boilerplate rules
  (`node_modules/`, `dist/`, `__pycache__/`, …), generated-artifact detection
  (lockfiles, `*.min.*`, source maps), 7-class file classification
  (source/test/config/docs/assets/generated/data), 512KB oversize guard.
- **Import graph** for JS/TS and Python: relative + tsconfig `paths` alias
  resolution, monorepo workspace packages with `@scope/pkg` subpath imports,
  entry detection from `package.json` `main`/`module`/`exports`/`bin` with a
  `dist/`→`src/` fallback, Python relative imports (`from .pkg.mod import X`)
  and from-import submodules, reachability analysis producing dead-code
  candidates.
- **Hotspots**: per-file commit counts over a configurable window
  (`git log --name-only`, correct for root commits); focus scoring that boosts
  1-hop import-graph neighbors at half weight.
- **`.context/` package**: `PROJECT.md` (AI briefing), `tree.txt` (pruned tree,
  `▲` hot / `✦` focus / `~` cold), `files.json` (tiered index, compact JSON),
  `manifest.json` (stats + reproducibility), all fitted to a per-profile token
  budget.
- **MCP server** (stdio): `vibe_pilot_scan`, `get_context`, `focus`,
  `list_files` tools; ~24k-character result truncation; stderr-only diagnostics.
- **Profiles**: `conservative` / `balanced` / `aggressive`.
- **Tests**: 12 tests in 7 suites, including an end-to-end MCP stdio JSON-RPC
  handshake test.
- **Benchmark**: 21 real repositories — 300.6M raw tokens → 877.1k brief tokens
  (−99.7%); raw data in `docs/benchmark.json`.
