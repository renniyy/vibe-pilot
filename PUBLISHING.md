# Publishing and spreading vibe-pilot

Launch runbook, current as of 2026-12-05. Two golden rules govern everything
below:

1. **Credentials never ride in chat, commits, or files.** Authenticate
   locally (`gh auth login`, `npm login`) or through GitHub Actions secrets.
   A token that has ever been pasted anywhere — including into an AI chat —
   is burned: rotate it immediately (GitHub: Settings → Developer settings →
   Tokens; npm: Access Tokens → Revoke). `.npmrc` in this repo references
   `${NPM_TOKEN}` only; it holds no secrets.
2. **A published version is immutable.** The npm registry and the MCP
   Registry both refuse edits to a live version. Every mistake becomes a new
   version. Slow down before `publish`.

## Spec target (documented on purpose)

- Current spec: **MCP 2026-07-28** (stateless core, `server/discover`,
  handles instead of sessions, cacheable lists; Roots/Sampling/Logging
  deprecated). Next spec lands **late March 2027**.
- Shipped wire format: the official **v2 TypeScript SDK**
  (`@modelcontextprotocol/server` ~2.4) serves the 2026-07-28 stateless core
  (`server/discover`, per-request construction) **and** the legacy initialize-era
  handshake every host speaks today — dual-era, proven by the stdio JSON-RPC
  smoke test and the in-memory round-trips. `vibe-pilot mcp --http` serves the
  same dual-era surface over Streamable HTTP with optional bearer auth.
- Compliance testing: **MCP Inspector ≥ 1.0.3** (October 2026 advisories
  included a critical token-theft + local command-execution bug); 2.17.0 is
  current as of 2026-11-27.

## Release procedure (npm)

npm hosts the code; the MCP Registry hosts metadata only. The registry
identity is `io.github.renniyy/vibe-pilot`, and `mcpName` in `package.json`
must equal it. `tests/launch.test.ts` enforces this, the SDK upper-bound
pin, the ≤100-char `server.json` description, and exact versions — so an
unpublishable state cannot pass CI.

1. Bump the version in `src/version.ts`, `package.json`, and `server.json`
   (top-level `version` **and** `packages[0].version`), and add the
   CHANGELOG entry. The test suite fails if any of these drift.
2. `npm install` (lockfile), `npm run build`, `npm test` — all green.
3. Commit, tag, push:
   ```bash
   git add -A && git commit -m "vibe-pilot 0.4.0 — <one line>"
   git tag v0.4.0 && git push origin main v0.4.0
   ```
4. The [Publish workflow](.github/workflows/publish.yml) fires on `v*.*.*`
   tags: `npm ci` → build → test → `npm publish --access public
   --provenance`. Requires the `NPM_TOKEN` secret in repo settings
   (npm → Access Tokens → **Generate New Token → Automation**, paste into
   GitHub → Settings → Secrets and variables → Actions). Provenance needs
   the public repo + the `id-token: write` permission the workflow already
   declares.
5. Verify: `npm view vibe-pilot version`, open the package page, and
   `npm pack --dry-run` locally to preview the exact tarball.
6. Manual fallback (interactive, no stored token): `npm login` then
   `npm publish`.

## MCP Registry (modelcontextprotocol.io)

`server.json` at the repo root is the registry payload. It was written
against the fetched 2025-12-11 schema: reverse-DNS `name`
(`io.github.<github-user>/<server>`), `description` ≤ 100 chars, exact
`version` (ranges and `latest` are rejected), and package entries requiring
camelCase `registryType` + `identifier` + `transport`.

```bash
mcp-publisher init                 # one-time scaffold, if not set up
mcp-publisher login github         # io.github.renniyy/* namespace
mcp-publisher publish server.json
curl -s "https://registry.modelcontextprotocol.io/v0/servers?search=io.github.renniyy/vibe-pilot&version=latest"
```

> **Tool-name caution (verified 2026-12-06):** the npm package currently
> named `mcp-publisher` is an unrelated third-party browser-automation
> tool, not the registry client. Before submitting, confirm the official
> publishing path from the registry's own docs at modelcontextprotocol.io
> and use that tool's documented command — do not `npx mcp-publisher`.

Verification-fetch failures, in the order they actually bite: a 301/302
redirect the registry will not follow, a WAF/bot challenge on non-browser
clients, a geo-block excluding cloud ranges, a broken IPv6 `AAAA` record, or
a `200 OK` that returns HTML instead of JSON. Your own `curl` succeeding
proves nothing. Automate publishing with GitHub Actions rather than a
laptop. The `login http` / `login dns` flows are only needed for
`com.example/*` domain-verified names — we use the GitHub namespace.

## Pre-flight status (checked 2026-12-05)

| kit item | status |
| --- | --- |
| Package on npm (registry hosts metadata only) | 0.4.0 live via the tag → Actions path with `--provenance` (signed SLSA statement, 2026-12-06). The publish step now defines `NPM_TOKEN` env so the repo-level `.npmrc` expansion no longer silently strips auth (the cause of an E404 on PUT). Future releases need a valid `NPM_TOKEN` secret — never a token that has touched a chat window — see golden rule 1 |
| Remote endpoint (Streamable HTTP, bearer auth, both eras) | done — 0.4.0 ships `vibe-pilot mcp --http` (loopback default; token required for non-loopback; 401 + `WWW-Authenticate` challenge) |
| Every tool has a title + deliberate readOnly/destructive/openWorld hints | done — all four tools, `openWorldHint: false` throughout |
| Every parameter has a schema description | done — zod `.describe()` on every field |
| Tool descriptions describe, never instruct | done — 0.2.2 rewrite |
| Tool names plain, stable, no dots | done — `scan`, `get_context`, `focus`, `list_files` (`vibe_pilot_scan` → `scan` in 0.3.1, the one deliberate rename; names now frozen) |
| SDK on the official v2 line with a bounded range | done — `@modelcontextprotocol/server` `^2.4.0` (v1 `@modelcontextprotocol/sdk` is superseded; the 1.x line stays maintained ~6 more months) |
| MCP Inspector ≥ 1.0.3 | verified — 2.17.0 current |
| Server Card at `/.well-known/ai-catalog.json` (SEP-2127) | possible now — with the 0.4.0 remote transport; not yet shipped |
| SECURITY.md + LICENSE + Dockerfile + glama.json in repo root | done |
| README: positioning sentence, demo above the fold, copy-paste configs | done — Claude Code, Cursor, Windsurf, VS Code, Cline; ChatGPT pending remote |
| Spec target documented | done — this file + README |
| README benchmark backed by a reproducible script | done — 0.3.1: `scripts/benchmark.mjs` (clone/run/report), real measurements dated and machine-stamped |

## Directories (submission tracker)

| channel | cost | gate | plan |
| --- | --- | --- | --- |
| Official MCP Registry | free | `mcp-publisher publish` | week 2 — first |
| Glama | free | submit + `glama.json` + Dockerfile | week 2 — badge gates awesome-mcp-servers |
| MCP Market | free | form | week 2 — highest directory search traffic |
| mcp.so | free | form | week 2 — skip the ~$39 featured tier at zero traction |
| mcpservers.org | free | form | week 2 — ~1 day approval |
| cursor.directory | free | form | week 2 — submit plugin + MCP + rule together |
| Cline Marketplace | free | PR (YAML) | week 2 — counts installs |
| awesome-mcp-servers | free | PR | week 3 — needs the Glama listing; ~2 weeks review |
| Docker MCP Catalog | free | PR | week 3 — root Dockerfile, LICENSE, SECURITY.md all present |
| GitHub MCP Registry | free | form | week 3 — small denominator (~770 servers) |
| PulseMCP | free | form | week 3 — the newsletter is the real value |
| L'Agora / L'Atlas | free | auto-import + claim | week 3 — live-tests remotes weekly (we have none yet) |
| Claude Connectors Directory | paid Claude plan | review | blocked on v0.4 remote |
| ChatGPT app directory | org verification | review | blocked on v0.4 remote |
| Google Connected Apps Platform | application | phased preview | apply early, expect slow |
| AWS Agent Registry (AgentCore) | n/a | GA | later |
| OpenTools | paid | — | skip |

## Review packs (when the v0.4 remote lands)

Claude and ChatGPT reviews share one pack: a reviewer test account (no 2FA,
no email codes, live writes disabled — the server answers "live changes are
off"), test cases that state the expected result ("the four named artifacts
exist and manifest totals match", never "ask for good results"), zero
calendar-dependent cases ("last 30 days", not "this month"), a demo video in
the ZIP, and per-connection logs so you can answer the only question that
matters after a rejection: did the reviewer ever reach the server? Plan the
timeline honestly: submitted → rejection → resubmit → approval is the
normal shape and can take a month.

## Launch copy

- **Positioning line**: vibe-pilot scans a repo and writes a compact
  `.context/` brief your agent reads first — so Cursor, Claude Code, and
  Windsurf pay for under 1% of the tokens instead of the whole repository.
- **Show HN title**:
  `Show HN: vibe-pilot – MCP server that prunes a codebase into a brief agents read first`
  Link the repo, not a landing page. Human-written only — HN bans
  AI-generated text and automated posting. Stay in the comments all day.
- **Reddit**: never from a fresh account (silent removal in r/mcp, no mod
  mail). Use r/SideProject, r/LocalLLaMA, r/ClaudeAI ("Built with Claude"
  flair). Skip r/opensource (bans MCP/AI projects; needs 1 year maintenance
  + 3 contributors) and r/programming.
- **Product Hunt**: personal account, live 12:01 AM PT, never ask for
  upvotes; harvest the comments into the next release.
- **X**: three posts — the demo clip, a transcript of one real agent
  session with the tool call visible, and the config snippet. No threads
  that need reading.

## 30-day plan

- **Week 1** — ship 0.3.1; record the real terminal GIF (asciinema + agg)
  to replace `docs/demo.svg` above the fold; publish the GitHub release
  with the benchmark table; confirm CI green on Node 20/24; watch the npm
  page for the provenance badge (first Actions-published release).
- **Week 2** — `mcp-publisher publish server.json`; then every free
  directory in parallel, Glama first (its badge gates awesome-mcp-servers);
  claim the auto-imported listings; add badges to the README.
- **Week 3** — awesome-mcp-servers PR after the Glama badge; Cline,
  Docker MCP Catalog, and GitHub MCP Registry PRs; publish a written
  build post (the benchmark methodology is the story, the tool is the
  demo); Show HN on Tuesday or Thursday morning US time.
- **Week 4** — harden the v0.4 remote transport (real deployments, TLS
  guidance, rate limits if anyone needs them) and pursue the Claude/ChatGPT
  connector reviews it unlocks; then settle into a weekly
  cadence of a version bump or a written teardown — 28,675 of 62,550
  registry servers shipped a new version in the last 30 days, and
  staleness reads as dead.

## Honest baseline

A documented $0 campaign for an open-source MCP server over 30 days: 650+
package installs (~150/mo), 3 Product Hunt upvotes, 12 followers, 2 GitHub
stars, Show HN at 1 point, r/mcp removed the post, 5 directories live and
several pending. The compounding came from listings, not from a single
viral post. Set expectations accordingly and measure installs, not applause.
