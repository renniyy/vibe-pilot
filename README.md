# vibe-pilot

[![npm](https://img.shields.io/npm/v/vibe-pilot)](https://www.npmjs.com/package/vibe-pilot)
[![CI](https://github.com/renniyy/vibe-pilot/actions/workflows/ci.yml/badge.svg)](https://github.com/renniyy/vibe-pilot/actions/workflows/ci.yml)
[![license](https://img.shields.io/badge/license-MIT-blue)](./LICENSE)
[![node](https://img.shields.io/badge/node-%3E%3D20-green)](./package.json)

vibe-pilot scans a repository and writes a compact `.context/` brief of it before you hand the repo to Cursor, Claude Code, or Windsurf. The brief is metadata only — entry points, import graph, git hotspots, a tiered file index — and it usually costs under 1% of the raw text: 312M tokens of raw repo text came back as an 881k-token brief across 21 well-known repositories (measured 5 Dec 2026, see [Benchmark](#benchmark)). No lockfiles, no fixtures, no `node_modules`.

```
312.0M raw tokens  →  881.4k brief tokens  (−99.7%)     measured across 21 real repos
```

![vibe-pilot demo — scan, context, focus](docs/demo.svg)

## The problem

Modern agents are context-limited and context-expensive. Drop a real repository into Cursor or Claude Code and you get:

- lockfiles, snapshots, fixtures, and vendored code that you pay for again on every turn;
- 133k files averaging ~14.9M tokens of raw text per repo, while the task usually touches 20–50 files;
- no way to tell the file you edited yesterday from a three-year-old fixture.

vibe-pilot fixes the input, not the model: it scans your repo, builds the JS/TS + Python import graph, reads git hotspots, and emits a compact `.context/` package your agent reads first.

## 60-second quick start

```bash
npm install -g vibe-pilot

cd your-project

# 1. see what your repo costs an agent (read-only)
vibe-pilot scan

# 2. generate the .context/ briefing package
vibe-pilot context

# 3. point your agent at it — e.g. add to your prompt:
#    "Read .context/PROJECT.md first, use .context/files.json as the file index."
```

`vibe-pilot init` writes a `vibe-pilot.config.json` (profile, hotspot window, default focus terms — see [Configuration](#configuration)) and adds `.context/` to your `.gitignore` in one step.

## What you get

`.context/` contains exactly four files:

| file | what it is | who reads it |
| --- | --- | --- |
| `PROJECT.md` | AI briefing: what the project is, entry points, hot files, focus area, dead-code candidates, stats table | humans + agents (start here) |
| `tree.txt` | pruned source tree with `▲` hot · `✦` focus · `~` cold annotations and per-directory token costs | agents doing discovery |
| `files.json` | tiered machine index of every file: class, tokens, hot commits, focus score, import counts | agents doing lookups |
| `manifest.json` | generation manifest + stats (reproducibility, CI checks) | tooling |

Nothing else. No lockfiles, no fixtures, no `node_modules`, no generated bundles — gitignore-aware, with built-in boilerplate rules and a 512KB oversize guard. The brief embeds **metadata only, never file contents**, so secrets in your working tree cannot leak into it.

## How it works

```mermaid
flowchart LR
    subgraph interfaces
        CLI["vibe-pilot CLI"]
        MCP["MCP server (stdio)"]
    end
    subgraph engine["core engine"]
        S["scanner<br/>gitignore + 7-class<br/>file classification"]
        G["import graph<br/>JS/TS + Python<br/>workspaces · tsconfig paths"]
        H["hotspots<br/>git log + focus<br/>1-hop neighborhood"]
        E["context builder<br/>token budget<br/>tiered index"]
    end
    CLI --> S
    MCP --> S
    S --> G --> H --> E
    E --> OUT[(".context/<br/>PROJECT.md · tree.txt<br/>files.json · manifest.json")]
    OUT --> AG["Cursor · Claude Code<br/>Windsurf · any LLM"]
```

1. **scan** — walk the repo honoring `.gitignore` plus built-in boilerplate rules (`node_modules/`, `dist/`, `__pycache__/`, lockfiles, `*.min.*`, …), classify every file into 7 classes, estimate raw token cost.
2. **graph** — parse JS/TS and Python imports, resolve relative paths, tsconfig path aliases, and monorepo workspace packages (`@scope/pkg`), detect entry points (package.json `main`/`exports`/`bin`, with `dist/`→`src/` fallback), then run a reachability analysis: anything unreachable is a dead-code candidate.
3. **hot** — `git log --name-only` over the last 30 days finds hotspots; a focus query boosts matches **and their 1-hop import neighbors** at half weight.
4. **context** — assemble the four artifacts under a token budget (balanced: 60k), trimming the tree and the index from the bottom until it fits.

## CLI reference

```
vibe-pilot scan [root]      read-only cost report: classes, tokens, entries, hot, cold
vibe-pilot context [root]   generate .context/ (the main command; --no-write previews)
vibe-pilot focus <query…>   rank files around a topic, incl. 1-hop neighbors
vibe-pilot init [root]      write vibe-pilot.config.json + gitignore .context/
vibe-pilot mcp              start the MCP server on stdio

options: --json · -p/--profile conservative|balanced|aggressive
         --focus <query> · --hot-days <n> · --no-write · --out <dir>
```

Profiles:

| profile | file cap | classes kept | hot window | token budget |
| --- | ---: | --- | ---: | ---: |
| `conservative` | 1MB | source, test, config, docs, assets, data | 60d | 150k |
| `balanced` *(default)* | 512KB | source, test, config, data | 30d | 60k |
| `aggressive` | 256KB | source, test | 14d | 25k |

## Configuration

Optional repo-level defaults in `vibe-pilot.config.json` (create one with `vibe-pilot init`):

```json
{
  "profile": "balanced",
  "hotDays": 30,
  "focus": null,
  "$schema": "https://raw.githubusercontent.com/renniyy/vibe-pilot/main/docs/config.schema.json"
}
```

`profile`, `hotDays` and `focus` become the defaults for `scan`, `context` and `focus`; explicit CLI flags always win. Malformed config files are ignored with a warning. Schema: [`docs/config.schema.json`](docs/config.schema.json).

## Use it as an MCP server

One binary, four tools: `scan`, `get_context`, `focus`, `list_files`.

- **Structured output**: every tool returns validated `structuredContent` (JSON, per the MCP structured-output feature) *plus* readable text, so both agents and programs can consume results.
- **Safe by default**: `get_context` previews without writing; it only writes when you pass `write: true`, and only to a directory validated to sit inside the repository (default `.context/`; escapes, `.git` and symlinked targets are rejected). The other three tools are read-only.
- **Bounded**: results truncate at ~24k characters; `limit` caps list sizes.
- **Spec era**: MCP 2026-07-28, served natively by the official v2 SDK (`@modelcontextprotocol/server` 2.4.0): stateless core with per-request construction and `server/discover`, **plus the legacy 2025-era `initialize` handshake** every host speaks today — dual-era, proven by the stdio JSON-RPC smoke test. Structured output on all four tools. Next spec lands late March 2027. Test with MCP Inspector ≥ 1.0.3 — current is 2.17.0.
- Diagnostics go to stderr — stdout stays a clean JSON-RPC stream.

**Claude Code**

```bash
claude mcp add vibe-pilot -- npx -y vibe-pilot mcp
```

or in `.mcp.json` / `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "vibe-pilot": {
      "command": "npx",
      "args": ["-y", "vibe-pilot", "mcp"]
    }
  }
}
```

**Cursor** — `~/.cursor/mcp.json`, same JSON block as above.

**Windsurf** — `~/.codeium/windsurf/mcp_config.json`, same JSON block as above.

**VS Code** — `.vscode/mcp.json`:

```json
{
  "servers": {
    "vibe-pilot": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "vibe-pilot", "mcp"]
    }
  }
}
```

**Cline** — `cline_mcp_settings.json`, same `mcpServers` JSON block as Claude Code.

### Remote deployment (optional)

The same binary also serves Streamable HTTP — both protocol eras on the wire — for connector and remote-host setups:

```bash
vibe-pilot mcp --http --port 3000                 # loopback only, no auth (local single-user)
vibe-pilot mcp --http --host 0.0.0.0 --token <t> # remote: token required (or set VIBE_PILOT_TOKEN)
```

Every request then needs `Authorization: Bearer <t>` (constant-time check, 401 with a `WWW-Authenticate` challenge otherwise; request bodies capped at 4MB). Binding a non-loopback host without a token is refused. Point hosts at `http://<host>:<port>/mcp`.

**ChatGPT connectors** need a remote (HTTPS) endpoint — run `vibe-pilot mcp --http --host 0.0.0.0 --token <t>` behind your HTTPS reverse proxy and point the connector at it.

Then ask your agent things like *"scan this repo and tell me where the dead code is"* or *"get the context brief for the payment module"* and it will call vibe-pilot itself.

## Benchmark

Real measurements, taken 5 Dec 2026 on a 2-core Linux CI box (Node 24): shallow clones (`--depth 1`), `balanced` profile, single run, no file writes. Regenerate the table yourself with `node scripts/benchmark.mjs` — it clones, measures and prints; the script is committed so the numbers are reproducible.

| repo | files | raw tokens | brief tokens | reduction | time |
| --- | ---: | ---: | ---: | ---: | ---: |
| [microsoft/vscode](https://github.com/microsoft/vscode) | 21,678 | 91.8M | 55.1k | −99.9% | 3237ms |
| [angular/angular](https://github.com/angular/angular) | 11,721 | 31.5M | 52.5k | −99.8% | 862ms |
| [prisma/prisma](https://github.com/prisma/prisma) | 14,907 | 31.1M | 53.2k | −99.8% | 1316ms |
| [vercel/next.js](https://github.com/vercel/next.js) | 32,930 | 27.5M | 56.9k | −99.8% | 2050ms |
| [huggingface/transformers](https://github.com/huggingface/transformers) | 6,363 | 23.9M | 56.6k | −99.8% | 894ms |
| [langfuse/langfuse](https://github.com/langfuse/langfuse) | 9,116 | 18.4M | 51.5k | −99.7% | 1006ms |
| [ant-design/ant-design](https://github.com/ant-design/ant-design) | 5,076 | 15.9M | 53.8k | −99.7% | 305ms |
| [django/django](https://github.com/django/django) | 7,032 | 12.7M | 50.9k | −99.6% | 370ms |
| [langchain-ai/langchain](https://github.com/langchain-ai/langchain) | 3,295 | 12.0M | 58.7k | −99.5% | 367ms |
| [facebook/react](https://github.com/facebook/react) | 7,294 | 10.9M | 49.2k | −99.5% | 499ms |
| [fastapi/fastapi](https://github.com/fastapi/fastapi) | 3,292 | 9.1M | 53.9k | −99.4% | 122ms |
| [electron/electron](https://github.com/electron/electron) | 3,031 | 8.0M | 56.4k | −99.3% | 162ms |
| [scikit-learn/scikit-learn](https://github.com/scikit-learn/scikit-learn) | 1,908 | 6.4M | 55.4k | −99.1% | 185ms |
| [vitejs/vite](https://github.com/vitejs/vite) | 2,997 | 4.6M | 54.4k | −98.8% | 138ms |
| [vuejs/core](https://github.com/vuejs/core) | 705 | 1.7M | 33.3k | −98.1% | 82ms |
| [modelcontextprotocol/servers](https://github.com/modelcontextprotocol/servers) | 468 | 1.6M | 20.8k | −98.7% | 91ms |
| [tailwindlabs/tailwindcss](https://github.com/tailwindlabs/tailwindcss) | 566 | 1.6M | 27.6k | −98.2% | 67ms |
| [axios/axios](https://github.com/axios/axios) | 535 | 1.3M | 20.9k | −98.4% | 44ms |
| [psf/requests](https://github.com/psf/requests) | 128 | 1.1M | 6.2k | −99.4% | 19ms |
| [lodash/lodash](https://github.com/lodash/lodash) | 65 | 554.2k | 3.7k | −99.3% | 13ms |
| [expressjs/express](https://github.com/expressjs/express) | 216 | 184.0k | 10.3k | −94.4% | 22ms |
| **21 repos total** | **133,323** | **312.0M** | **881.4k** | **−99.7%** | 13–3237ms |

"Time" is the engine pipeline (scan → `git log` → import graph → brief build), not a cold npx start. Shallow clones mean the git pass sees one commit, so hotspot counts are minimal by construction — timing still includes the git call. Token counts are the `bytes/4` and `bytes/3` heuristics, not tokenizer output; treat them as cost estimates, not invoices.

## Security

vibe-pilot runs locally over stdio, makes **no network calls**, and embeds **no file contents** into the brief (metadata only — so secrets in your tree cannot leak into agent context). Symlinked directories are not followed, and `git` is only ever invoked as `git log` with a fixed argument array. The MCP surface is safe-by-default: only `get_context` with an explicit `write: true` touches the filesystem, and the output directory is validated in code — escapes outside the repo, `.git` targets, and symlinked paths are all rejected. Details: [SECURITY.md](SECURITY.md).

## Development

```bash
git clone https://github.com/renniyy/vibe-pilot && cd vibe-pilot
npm install
npm run build
npm test      # 53 tests in 9 suites, incl. MCP protocol round-trips (stdio + Streamable HTTP), launch-metadata checks and write-containment regressions
```

Project conventions, architecture notes and troubleshooting live in [AGENTS.md](AGENTS.md).

## Roadmap

- **v0.4** — ✅ shipped: v2 SDK era migration (dual-era wire) + Streamable HTTP remote transport (`vibe-pilot mcp --http`).
- **next** — Go and Rust import graphs; GitHub Action that commits a refreshed `.context/` on PRs; per-workspace profiles for monorepos.
- **ideas** — `--watch` mode; blame-weighted focus; docstring extraction into PROJECT.md; `get_context` streaming for huge monorepos.

## License

[MIT](./LICENSE) © renniyy

<!-- vibe-pilot: generated .context/ brief keeps agents focused -->
