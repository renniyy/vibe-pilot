# Changelog

All notable changes to vibe-pilot are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project
adheres to [Semantic Versioning](https://semver.org/).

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
