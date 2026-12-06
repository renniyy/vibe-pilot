# Security Policy

vibe-pilot is a local, single-user developer tool (CLI + stdio MCP server). This
document describes its trust model, the guarantees it gives, and how to report
vulnerabilities.

## Trust model

- **Local stdio by default.** The MCP server binds to stdin/stdout. It makes
  no outbound requests, and ships no authentication surface because there is
  nothing to authenticate — the host process is the user.
- **The opt-in remote face (`vibe-pilot mcp --http`) adds a network listener
  and therefore an auth boundary.** It binds loopback by default; the CLI
  refuses to bind a non-loopback host without a bearer token (`--token`/
  `VIBE_PILOT_TOKEN`). Token comparison is constant-time (hash-then-
  `timingSafeEqual`), failures answer 401 with a `WWW-Authenticate: Bearer`
  challenge, and request bodies are capped at 4MB before buffering. The
  endpoint serves both protocol eras per-request statelessly — there is no
  session state to hijack. Put it behind TLS for any real remote deployment.
- **The scanned repository is untrusted input.** File names, paths, package.json
  fields and commit history are attacker-controllable data. Tool descriptions are
  static strings, and generated briefs label repo-derived metadata as *data, not
  instructions*, to blunt prompt-injection via repo content.

## Guarantees

1. **The brief embeds metadata only, never file contents.** A `.context/`
   package contains paths, sizes, classes, token estimates and import-graph
   relationships. The bytes of your source files — including `.env` values,
   keys and credentials — never appear in the brief or in any MCP tool result.
   (Regression-tested: a fixture repo with planted secrets must produce a
   secret-free brief.)
2. **Writes are opt-in and confined.** The MCP `get_context` tool is
   preview-only by default; `write: true` writes exactly the four artifacts
   into `.context/` (or `out_dir`), and regeneration never deletes unrelated
   files in that directory. All writes flow through one choke point
   (`writeArtifacts()` in `src/core/context.ts`), which rejects an output
   directory that escapes the repository root, points at the root itself,
   sits under `.git`, or is reached through a symlink — checked both before
   `mkdir` (path + lstat) and after it (realpath containment), so no caller
   (CLI `--out`, MCP `out_dir`) can bypass the guarantee. All other tools are
   read-only. The CLI `context` command writes because running it is
   explicit user intent, and `--no-write` previews.
3. **No shell, no injection.** The only subprocess is `git log` with a fixed
   argument array (`execFileSync`, no shell). Paths are never interpolated
   into commands.
4. **No traversal via symlinks.** Symlinked directories are not followed by
   the scanner, and paths are emitted relative to the scan root.
5. **Bounded output.** Tool results truncate at ~24k characters; the brief is
   fitted to a per-profile token budget; oversize files are flagged, not read
   into results. HTTP request bodies are capped at 4MB.

## OWASP MCP Top 10 (2025) mapping

| risk | status in vibe-pilot |
| --- | --- |
| MCP01 Token mismanagement & secret exposure | No tokens are handled; secret *values* cannot enter the brief (metadata-only design) |
| MCP02 Privilege escalation via scope creep | No scopes; single-user local tool; no privilege boundary to creep |
| MCP03 Tool poisoning | Tool descriptions are static, reviewed strings; no runtime description changes |
| MCP05 Command injection & execution | Only `git log` with fixed argv via `execFileSync`; no shell |
| MCP06 Prompt injection via contextual payloads | Repo content never embedded in results; briefs carry an explicit data-not-instructions label |
| MCP07 Insufficient authn/authz | stdio: not applicable (host process is the user). Remote face: opt-in bearer token, constant-time comparison, loopback-default with non-loopback-requires-token enforced in code, 401 + `WWW-Authenticate` challenge |
| MCP08 Lack of audit/telemetry | Diagnostics to stderr; `manifest.json` records every generation |
| MCP10 Context injection & over-sharing | The product's whole point: budgets, pruning, and no raw file contents |

## Reporting a vulnerability

Open a private security advisory at
<https://github.com/renniyy/vibe-pilot/security/advisories/new>. Please include
a reproduction (a repo layout is usually enough) and the version from
`vibe-pilot --version`.
