# @glintbase/cli

> **Glintbase Agent Harness (ARS 3.4)** — Autonomous Agent-Readiness Auditor & CI Drift Shield.
>
> Scores with [`@glintbase/scanner-core`](https://www.npmjs.com/package/@glintbase/scanner-core), the same ARS 3.4 engine as [scan.glintbase.dev](https://scan.glintbase.dev).

[![Version](https://img.shields.io/npm/v/@glintbase/cli.svg?style=flat&color=3b82f6)](https://www.npmjs.com/package/@glintbase/cli)
[![Smithery Badge](https://smithery.ai/badge/@glintbase/cli)](https://smithery.ai/server/@glintbase/cli)
[![Glama](https://glama.ai/mcp/servers/athertech/glintbase-cli/badges/score.svg)](https://glama.ai/mcp/servers/athertech/glintbase-cli)
[![License](https://img.shields.io/badge/license-Apache--2.0-green.svg)](LICENSE)
[![Tests](https://img.shields.io/badge/tests-152%20passing-brightgreen.svg)](tests/)
[![Node](https://img.shields.io/badge/node-%3E%3D20-blue.svg)](https://nodejs.org)

---

## Overview

AI coding agents (**Claude Code**, **Cursor**, **Codex**, **Antigravity**, **OpenCode**) and autonomous answer engines (**ChatGPT Search**, **Perplexity**) are rapidly becoming the primary consumers of web documentation, SDKs, and developer APIs. 

Many web services break in predictable ways when agents use them:
- Non-existent doc paths return **HTTP 200 Single-Page Application (SPA) HTML shells**, causing agents to hallucinate non-existent API parameters.
- APIs hide authentication requirements behind human web dashboards instead of machine-readable **`auth.md`** handbooks.
- Sites lack standardized **Model Context Protocol (MCP)** endpoints, forcing agents to burn tens of thousands of tokens scraping HTML.
- `robots.txt` files unintentionally block AI agent user-agents.

**Glintbase audits and remediates software for autonomous agents.** To watch real agent harnesses work through a site, see the Live Agent Race at [scan.glintbase.dev/race](https://scan.glintbase.dev/race).

---

## Quickstart

Run directly with `npx` (no global install required):

```bash
# Run a full ARS 3.4 audit against any public URL
npx @glintbase/cli audit https://api.example.com

# Or audit your local codebase
npx @glintbase/cli audit .
```

Or install globally:

```bash
npm install -g @glintbase/cli
```

### Install Agent Skills (skills.sh)

Install the 7 official Glintbase playbooks directly into your agent environment (Claude Code, Cursor, Windsurf, Antigravity):

```bash
npx skills add athertech/glintbase-cli
```

| Playbook | Command / Directory | Description |
|---|---|---|
| **`agent-readiness`** | `skills/agent-readiness` | Master framework for auditing, scoring, and optimizing web apps across the 4 ARS 3.4 layers |
| **`living-artifacts`** | `skills/living-artifacts` | Design specifications for `llms.txt`, `llms-full.txt`, and `ard.json` machine entrypoints |
| **`agent-auth`** | `skills/agent-auth` | Machine authentication handbook, WorkOS `auth.md`, and OAuth2 client credentials |
| **`streamable-mcp`** | `skills/streamable-mcp` | Production streamable HTTP MCP server architecture under Anthropic MCP standard |
| **`webmcp`** | `skills/webmcp` | Client-side tool registration via `window.modelContext` for browser-operating agents |
| **`token-tax-schema`** | `skills/token-tax-schema` | Keeping docs lean and OpenAPI/MCP schemas explicit (descriptions, types, required lists) |
| **`ci-drift-shield`** | `skills/ci-drift-shield` | Automated GitHub Actions workflow to block score regressions and post interactive PR comments |

---

## Score version: ARS 3.4

- `@glintbase/cli` 4.0.1 depends on `@glintbase/scanner-core` `^3.5.2`, so a fresh install resolves scanner-core 3.6.0
  and scores with **ARS 3.4** (`score_version: ars-3.4.0`, 124 registered checks in 4 layers: Discovery,
  Access & Understanding, Usability & Interoperability, Payments). `glintbase --version` prints the score version
  and engine version in use.
- **MCP probing is canary-only.** The scanner lists a server's tools and sends one call to a tool name that cannot
  exist; it never calls a real tool on someone else's MCP server. Checks that would need a real tool call
  (such as `mcp-honest-schemas`) are never measured and stay out of the score.
- Scores are not comparable across score versions; compare `score_version` before comparing numbers.

## What's new in 3.3.0: one engine for CLI and web

- **Same scoring as scan.glintbase.dev.** The CLI no longer ships its own copy of the rules: audits run
  `runArs3Probes` from `@glintbase/scanner-core` (ARS 3.3, `score_version: ars-3.3.0`, 137 registered checks).
- **Scores are not comparable across score versions** (3.1.x used ARS 3.0 rules, 3.4 used ARS 3.3). ARS 3.3 never credits a check it could not
  verify: unverifiable checks are `skip`/`na` and leave the denominator instead of passing by assumption.
- **Evidence coverage** is printed under every score (`Measured X of 137 checks · Y% of scored points verified`,
  plus any low-evidence layers) and included as `evidence` in `--json` output.
- **`glintbase mcp lint <url>`** lints a remote MCP server (wire forms, hidden auth gates, schema honesty,
  destructive-tool hints, error envelopes).
- **`glintbase check <url> <ids>`** now takes exact registry check ids (e.g. `llms-txt-exists,anti-spa-404`).
- **URL policy:** live probes use the engine's SSRF policy, so loopback/private hosts (e.g. `localhost:3000`)
  and non-standard ports are refused for URL audits. Audit a local project with `glintbase audit <dir>`.

## Core Commands

### 1. `glintbase audit [target]`
Executes the comprehensive **ARS 3.4** (Agent Readiness Standard) audit across the 124 registered checks and 4 operational layers with dynamic denominator scoring. Every score reports its `score_version` and evidence coverage (how many checks could actually be measured):
- **Layer 1: Discovery** (`robots.txt`, `ard.json`, agent prompt rules, Wikidata claims).
- **Layer 2: Access & Understanding** (No-JS SSR density, `llms.txt`, `Accept: text/markdown`, Anti-SPA 404 canaries).
- **Layer 3: Usability & Interoperability** (Streamable HTTP MCP, typed tool schemas, WorkOS `auth.md`, RFC 9728).
- **Layer 4: Payments & Commerce** (UCP/ACP manifests, x402 micropayments — non-commerce sites get unpenalized `N/A`).

```bash
# Basic audit
glintbase audit https://api.example.com

# Export comprehensive executive Markdown audit report
glintbase audit https://api.example.com --report report.md

# Enforce strict score threshold in scripts
glintbase audit . --fail-under 80

# Re-verify specific registry checks (exit 1 if any fails, 2 for unknown ids / invalid URL)
glintbase check https://api.example.com llms-txt-exists,anti-spa-404
```

Local targets: `glintbase audit .` (or any directory) runs the codebase audit, which feeds what it finds in
the repo (llms.txt, auth.md, robots.txt, routes, MCP route, ...) into the same engine. Live URL audits only
run against public hosts.

---

### 2. `glintbase fix [target]`
Autonomous doctor and code remediation engine. Synthesizes living agent specifications and patches directly into your project.

```bash
# Interactive single-key review of AST-generated patches
glintbase fix

# Automatically apply all recommended fixes
glintbase fix -y

# 1-Click Git PR Staging: creates branch, generates patches, commits, and provides PR snippet
glintbase fix --branch glintbase/agent-readiness
```

**Synthesizes:**
- `public/llms.txt` and `public/llms-full.txt` (H1 project index & token-budgeted markdown catalog).
- `public/auth.md` (WorkOS-compliant machine authentication guide with YAML frontmatter).
- `public/robots.txt` (AI crawler permissions with Content-Signals).
- `public/.well-known/ard.json` (Agent Resource Discovery v0.91 manifest).
- `app/api/mcp/route.ts` (Streamable HTTP Model Context Protocol handler).
- `app/not-found.tsx` / `pages/404.tsx` / Express 404 (Anti-SPA route returning true HTTP 404 status).

---

### 3. `glintbase ci [url]`
Enterprise CI/CD quality gate and PR drift detector for GitHub Actions, GitLab CI, and CircleCI.

```bash
# Run CI quality gate (exit code 1 if score drops below threshold)
glintbase ci https://staging.example.com --fail-under 80

# Run with PR drift detection against base branch
glintbase ci . --fail-under 75 --pr-drift
```

---

### 4. `glintbase mcp`
Launch the official **Glintbase Model Context Protocol (MCP)** Server for AI coding agents (**Claude Code**, **Cursor**, **Windsurf**, **Antigravity**).

Delivers **14 tools** and **9 bundled skills**. Every number a tool returns is either measured (a real HTTP request or file read) or labelled as an estimate with its method.

```bash
# Default: Stdio transport for IDE integration (Claude Code, Cursor)
glintbase mcp

# Streamable HTTP SSE transport for remote agents / container workers
glintbase mcp --http --port 3001

# Instant Public Tunnel: Spawns an ephemeral Cloudflare Quick Tunnel
# (Provides a public https://...trycloudflare.com endpoint with zero config)
glintbase mcp --share

# Lint a remote MCP server (exit 2 invalid URL, 3 below --fail-under)
glintbase mcp lint https://api.example.com/api/mcp
glintbase mcp lint https://api.example.com/api/mcp --fail-under 80 --ci
glintbase mcp lint https://api.example.com/api/mcp --json
```

#### Connect in Claude Code (`.mcp.json`)
```json
{
  "mcpServers": {
    "glintbase": {
      "command": "glintbase",
      "args": ["mcp"]
    }
  }
}
```

#### Connect in Cursor (`~/.cursor/mcp.json`)
```json
{
  "mcpServers": {
    "glintbase": {
      "command": "npx",
      "args": ["-y", "@glintbase/cli", "mcp"]
    }
  }
}
```

#### The 14 MCP Tools Available to Your Agent:
- `glintbase_audit`: Full ARS 3.4 audit across 4 layers (Discovery, Access, Usability, Payments), with `score_version` and evidence coverage.
- `glintbase_get_score`: Compact score card.
- `glintbase_discover_surfaces`: Which agent entrypoint files exist in a codebase (`robots.txt`, `llms.txt`, `auth.md`, `ard.json`, `/api/mcp`, WebMCP, OpenAPI).
- `glintbase_measure_doc_size`: Bytes and characters of each markdown doc, read from disk, plus an estimated token count (chars / 4, labelled as an estimate). A cost is shown only if you pass a price.
- `glintbase_lint_schemas`: Static lint of the OpenAPI operations and MCP tool `inputSchema`s the project declares, each issue with its file and JSON location. Reports nothing when no schema file exists.
- `glintbase_generate_artifact`: Generate an agent artifact (`robots`, `llms`, `auth`, `mcp`, `not-found`, `middleware`, ...) with structural pre-flight checks in memory.
- `glintbase_sandbox_validate`: Structural pre-flight checks (parse, required keys, required substrings) on proposed files before writing to disk.
- `glintbase_inspect_webmcp`: Text check of a WebMCP provider component for `modelContext`, `registerTool` and `modelContextReady`.
- `glintbase_ci_gate`: CI score threshold plus git drift check, with PR markdown.
- `glintbase_get_skill` / `glintbase_install_skill`: Read or install a bundled skill.
- `glintbase_audit_canaries`: Soft-404 check. For a URL, one real request to a nonexistent path and its real status (`UNREACHABLE` if no response). For a directory, whether a 404 handler file exists; no status code is reported.
- `glintbase_verify_agent_auth`: What `auth.md` documents (schemes and endpoints it mentions), plus a real GET of the RFC 9728 discovery document for URLs.
- `glintbase_audit_mutation_safety`: State-changing routes and whether each handler's source mentions an idempotency key (a text match, not proof of enforcement).

---

## GitHub Action Integration

Add Glintbase as an automated PR drift shield in `.github/workflows/agent-readiness.yml`:

```yaml
name: Agent Readiness Drift Shield

on:
  pull_request:
    branches: [main]
  push:
    branches: [main]

jobs:
  glintbase:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Setup Node.js
        uses: actions/setup-node@v4
        with:
          node-version: 20

      - name: Run Glintbase ARS 3.4 Quality Gate
        uses: ./action.yml
        with:
          target: '.'
          fail-under: 75
          comment: true
          github-token: ${{ secrets.GITHUB_TOKEN }}
```

Every pull request receives a sticky Markdown comment highlighting:
- ARS 3.4 Composite Score & Grade.
- Score drift delta against the base branch (`+8 pts` or `-12 pts`).
- Committable GitHub suggestions ready for 1-click merge.

---

## Specifications & Standards Supported

- **ARS 3.4**: Dynamic-denominator Agent Readiness Standard (124 checks), via `@glintbase/scanner-core`.
- **Model Context Protocol (MCP)**: Streamable HTTP and SSE transports (Anthropic spec 2024-11-05).
- **W3C WebMCP**: Browser-native `window.modelContext` and dynamic `registerTool` client architecture.
- **Agentic Resource Discovery (ARD)**: Specification v0.91 (`.well-known/ard.json`).
- **WorkOS `auth.md`**: Machine-readable authentication documentation standard.
- **RFC 9728**: OAuth 2.0 Protected Resource Metadata.
- **RFC 7807**: Problem Details for HTTP APIs.
- **Content-Signals**: `search=yes, ai-train=no`.

---

## Development & Publishing

### Local Development
```bash
# Clone the repository
git clone https://github.com/athertech/glintbase-cli.git
cd glintbase-cli

# Install dependencies
npm install

# Run TypeScript typechecker
npm run typecheck

# Run Vitest test suite
npm test

# Build production bundle with tsup
npm run build

# Run locally in development mode
npm run dev -- audit .
```

### Scoring engine

The ARS rules live in [`@glintbase/scanner-core`](https://github.com/Glintbase/glintscanner/tree/main/core)
(built from the scanner repo). To work against an unpublished engine build, pack it and install the tarball
without saving (keeps `package.json` on the semver range):

```bash
(cd ../glintscanner/core && npm run build && npm pack --pack-destination /tmp)
npm install --no-save /tmp/glintbase-scanner-core-3.6.0.tgz
```

### Publishing to npm

Publish `@glintbase/scanner-core` first whenever the CLI depends on a new engine version.
The package is published under `@glintbase/cli`:

```bash
# Ensure you are logged into npm
npm whoami

# Check package contents before publishing
npm pack --dry-run

# Publish public package (prepublishOnly runs typecheck, test, and build automatically)
npm publish --access public
```

---

## License

[Apache-2.0](LICENSE) © Glintbase
