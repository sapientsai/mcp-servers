# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Three folders of the [sapientsai/mcp-servers](https://github.com/sapientsai/mcp-servers) workspace make up the SSH servers. This file covers all three; `servers/ssh-fleet` and `servers/ssh-core` point here.

| Folder               | npm name                  | Role                                                                                                                                                                                                                                                                                             |
| -------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `servers/ssh-core`   | `@ssh-mcp/core` (private) | Shared SSH pool (`createPool`), tmux command builders (`tmuxList`/`tmuxSend`/`tmuxRead`/`tmuxKeys`), auth resolution (`resolveAuth`), and SSH exec helpers. Bundled into both servers; not published separately, so it must stay a `devDependency` of each (`test/package.spec.ts` guards this). |
| `servers/ssh-client` | `ssh-client-mcp-server`   | Single-host MCP server — `exec` + `tmux_*` tools for one SSH host, configured via CLI flags.                                                                                                                                                                                                     |
| `servers/ssh-fleet`  | `ssh-fleet-mcp-server`    | Multi-host fleet MCP server — `hosts_list`, `fleet_setup` + host-routed `exec`/`tmux_*` tools and a `check` subcommand, driven by a TOML fleet config (`--config=` flag or `SSH_FLEET_CONFIG` env or `~/.config/ssh-fleet/fleet.toml`).                                                          |

Both servers consume `@ssh-mcp/core` for all SSH and tmux logic. After a build, `pnpm check:package` in `servers/ssh-client` or `servers/ssh-fleet` packs that server, inspects the tarball, installs it, and starts it through npm's bin link. It is the last step of each server's `ci`, so CI and the publish job run it.

The connector package (`ssh-client-mcp-server`) retains its original published identity and public API unchanged.

## Releases

Each server releases on its own, from the repo root: `pnpm release ssh-client <level>` or `pnpm release ssh-fleet <level>`, then `git push --follow-tags`. That tags `<package>@<version>` and `.github/workflows/publish.yml` publishes that one package. `@ssh-mcp/core` is never released: each server bundles it.

Both servers' `version` script runs `servers/ssh-core/scripts/stamp-server-json.mjs`, so a release bumps `server.json` with `package.json`. `servers/ssh-core/scripts/` also holds `check-package.mjs`. Both scripts serve both servers, which is why they live in the shared folder.

## Development Commands

Each package delegates all tooling to [`ts-builds`](https://github.com/jordanburke/ts-builds). Run from the **repo root** to hit every server in the workspace:

- **Validate all**: `pnpm validate` - Full chain per package: format → lint → typecheck → test → build
- **Per-package**: `cd servers/<name> && pnpm validate`
- **CI**: `pnpm run ci` - The same chain per package, checking format and lint without fixing, as CI and `prepublishOnly` run it (type `run`: `pnpm ci` is a clean install)

Within any package:

- **Build**: `pnpm build` - Production build via tsdown → `dist/` (dev builds go to `lib/`)
- **Dev**: `pnpm dev` - tsdown watch mode
- **Test**: `pnpm test` / `pnpm test:watch` / `pnpm test:coverage`
- **Lint/Format**: `pnpm lint` / `pnpm format` (both auto-fix); `*:check` variants for CI
- **Inspect** (connector/orchestrator): `pnpm inspect` - Build + launch MCP Inspector

## Architecture

### `@ssh-mcp/core` (`servers/ssh-core`)

Shared logic consumed by both servers. Not published; bundled by tsdown into each server's `dist/`.

- **`pool.ts`** — `createPool(hosts, opts, factory?)` returns a `Pool` with per-host SSH connection pooling (concurrency cap, idle eviction, acquire timeout, reconnect-once, graceful shutdown).
- **`tmux.ts`** — Pure tmux command builders and result interpreters: `tmuxList`, `tmuxSend`, `tmuxRead`, `tmuxKeys`. All accept a `TmuxRunner` (a thin `(cmd: string) => Promise<CommandResult>` function). Also exports `validateSession` and `validateKey` for session-name and key validation.
- **`auth.ts`** — `resolveAuth(opts)` resolves the four auth modes (key file, key env var, ssh-agent, password env) into an `ssh2` `ConnectConfig` fragment.
- **`ssh.ts`** — Low-level SSH exec over an `ssh2` connection.
- **`proc.ts`** — `ProcessRunner` seam over `child_process` (`run` to completion, `spawn` a long-lived child) and `childEnv`, the allowlisted environment every OpenSSH child gets.
- **`ca.ts`** — CA custody for `ca` auth: `startCaCustody` (private `ssh-agent`, keys loaded on stdin, crash recovery), `mint` (10-minute certificates via `ssh-keygen -U -s`), `socketPathFor`, `checkOpenSsh`.
- **`openssh.ts`** — `opensshConnect`, a second `ConnectFactory`: an `ssh` ControlMaster per (agent, host), exec over its socket with no fallback path, retirement at certificate expiry.

### `ssh-client-mcp-server` (`servers/ssh-client`)

Single-host MCP server. Entry point: `src/index.ts`.

- **MCP Tools**: `exec`, `tmux_list`, `tmux_send`, `tmux_read`, `tmux_keys` (all routing to one configured SSH host).
- **Configuration**: CLI flags `--host`, `--user`, `--port`, `--password`/`--key`/`--key-env`/`--agent`, `--tmux-session`.
- **Transport**: stdio.

### `ssh-fleet-mcp-server` (`servers/ssh-fleet`)

Multi-host fleet MCP server. Entry point: `src/index.ts`.

- **`fleet.ts`** — TOML fleet config parser (`parseFleet`). Enforces the secrets-by-reference rule (inline `password`/`private_key` rejected). Produces a validated `Fleet` with `HostEntry[]` and `PoolSettings`.
- **`runners.ts`** — `buildFleetRunner` resolves per-host SSH configs and wraps the `@ssh-mcp/core` pool into a `FleetRunner`.
- **`policy.ts`** — Per-host policy: `parsePolicyTable` / `resolvePolicy` validate `[defaults.policy]` / `[hosts.policy]`; `evaluate` turns a request into an allow/deny `Verdict` (readonly allowlist with a shell-metacharacter reject list, `needs_approval`, tmux gate, `agents`).
- **`audit.ts`** — `createAuditor` writes a `decision` JSONL line before each tool call and a `result` line after; `openAuditLog` opens the `[audit].path` file (mode `0600`) and fails startup if it can't be written.
- **`template.ts`** — `FLEET_TEMPLATE`, the all-comments starter config; `test/template.spec.ts` checks every example block parses once uncommented.
- **`setup.ts`** — first-start steps and setup reporting: `resolveConfigPath`, `ensureConfig` (creates the template at the default path only), `ensureCaKeyFiles` (creates a missing CA `key_file`), `setupReport` (the `fleet_setup` answer; never includes a password value or `key_cmd` string).
- **`build-info.ts`** — `buildInfo()`, the commit/branch/date that `tsdown.config.ts` injects through `define` (`__FLEET_BUILD__`) and `createServer({ build })` returns from `info`; empty in unbuilt source.
- **`check.ts`** — `runCheck` for the `check` subcommand: runs `true` on every host as the operator (policy skipped, audited with `bypass: "policy"`), using its own `<runtime_dir>-check`.
- **`handlers.ts`** — `makeHandlers`, the tool handlers, tested with a fake `FleetRunner`.
- **`src/index.ts`** — the bin: export-free, always runs `main()` or `check`, as the connector's does. Wires the server. Registers `hosts_list`, `fleet_setup` (read-only, no params), `exec`, `tmux_list`, `tmux_send`, `tmux_read`, `tmux_keys` (all but the first two with a required `host` param). Config and key creation run only in `main()` before the server starts; no tool writes.
- **Config discovery**: `--config=<path>` → `SSH_FLEET_CONFIG` env → `~/.config/ssh-fleet/fleet.toml`. Only the default path is created on first start; a missing explicit path fails startup. Zero hosts is a valid config.

### Key Dependencies (shared)

- `somamcp` - MCP framework on the MCP TypeScript SDK 2.x (provides `createServer` from `somamcp/node`, `UserError` with `category`/`suggestions`, telemetry, the `info` tool). Node servers must import `createServer` from `somamcp/node`; the bare `somamcp` entry has no stdio transport.
- `functype` - Functional types (`Option`, `Either`, `List`, `Try`) for config parsing and error accumulation
- `functype-os` - OS helpers: `Path.expand` (tilde/env expansion), `Fs.readFile`, `Platform.userInfo()`
- `ssh2` - SSH client implementation
- `smol-toml` - TOML parser (orchestrator only)
- `zod` - Schema validation for tool parameters

### Introspection

somamcp auto-registers one tool alongside the server's own tools:

- `info` — server name, version, build (the fleet server passes its commit/branch/date), runtime, and capability counts

Disable with `enableIntrospection: false` in `createServer()` options.

## Build Output (per package)

- Dev builds → `lib/` (sourcemaps, unminified), production builds → `dist/` (minified)
- Binary entry point: `dist/index.js` (shebang preserved, executable bit set by tsdown)
- Published packages contain `lib/` and `dist/` per `files` field in `package.json`
