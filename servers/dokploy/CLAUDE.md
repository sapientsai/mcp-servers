# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

A comprehensive MCP (Model Context Protocol) server for [Dokploy](https://dokploy.com/) - the open-source, self-hosted PaaS. Provides **31 tools** (one per category, using action enums) for managing deployments, applications, databases, domains, and servers through AI assistants.

Built with **somamcp** (Node entry `somamcp/node`), **ts-builds**, and **Zod**. Supports stdio (default for npx/CLI) and httpStream (for Docker/remote) transports.

## Development Commands

```bash
pnpm validate        # Main command: format + lint + test + build (use before commits)
pnpm run ci          # validate's checks without fixing, as CI runs them (type `run`: `pnpm ci` is a clean install)

pnpm format          # Format code with oxfmt
pnpm format:check    # Check formatting only

pnpm lint            # Fix lint issues
pnpm lint:check      # Check lint issues only

pnpm test            # Run tests once
pnpm test:watch      # Run tests in watch mode
pnpm test:coverage   # Run tests with coverage

pnpm build           # Production build (outputs to dist/)
pnpm dev             # Development build with watch mode

pnpm typecheck       # Check TypeScript types

pnpm inspect         # Build + open MCP Inspector to verify tools
```

### Running a Single Test

```bash
pnpm test -- --testNamePattern="pattern"    # Filter by test name
pnpm test -- test/specific.spec.ts          # Run specific file
```

## Architecture

### Project Structure

```
src/
├── index.ts                    # somamcp server setup, tool registration, transport config
├── bin.ts                      # CLI entry point (stdio default, --version, --help)
├── client/
│   ├── dokploy-client.ts       # API client (singleton, x-api-key auth, GET/POST)
│   └── errors.ts               # ApiError types, ValidationError, formatApiError
├── generated/                  # Generated from openapi.json — do not hand-edit
│   ├── dokploy-api.ts          # openapi-typescript output (pnpm openapi:generate)
│   ├── helpers.ts              # RequestBody<T> / QueryParams<T> extractors
│   └── index.ts                # Re-exports the generated types
├── tools/
│   ├── index.ts                     # Re-exports all tool registration functions
│   ├── types.ts                     # ToolServer — narrowed SomaServerInstance
│   ├── tool-utils.ts                # pickDefined, env merge/mask helpers, jsonSection
│   ├── project-tools.ts             # 1 tool (7 actions) - CRUD + duplicate + reassign
│   ├── application-tools.ts         # 1 tool (31 actions) - full app lifecycle + search + nginx quickstart + high availability + source
│   ├── compose-tools.ts             # 1 tool (27 actions) - Docker Compose management + search + source + templates
│   ├── git-provider-tools.ts        # 1 tool (5 actions)  - connected git providers, their repos and branches
│   ├── git-source.ts                # setSource's shared names → each provider's fields
│   ├── deployment-tools.ts          # 1 tool (7 actions) - list, queueList, killProcess, readLogs, remove, rollback, removeRollback
│   ├── docker-tools.ts              # 1 tool (17 actions) - containers, container files, events, health, disk usage
│   ├── docker-volume-tools.ts       # 1 tool (8 actions) - volumes + files inside them
│   ├── docker-image-tools.ts        # 1 tool (3 actions) - image inventory
│   ├── network-tools.ts             # 1 tool (9 actions) - Docker networks + host import/resync
│   ├── overview-tools.ts            # 1 tool (3 actions) - fleet-wide rollups (read-only)
│   ├── dns-provider-tools.ts        # 1 tool (11 actions) - DNS providers + zone/record CRUD
│   ├── vault-provider-tools.ts      # 1 tool (7 actions) - external secret managers; names never values
│   ├── domain-tools.ts              # 1 tool (10 actions) - domain/DNS management
│   ├── redirects-tools.ts           # 1 tool (4 actions) - URL redirect rules on applications
│   ├── server-tools.ts              # 1 tool (15 actions) - remote server management + metrics + services on a server + Swarm views
│   ├── server-security-tools.ts     # 1 tool (12 actions) - fail2ban, SSH settings, ports, sessions
│   ├── telemetry-provider-tools.ts  # 1 tool (10 actions) - ship logs/metrics out; never echoes credentials
│   ├── sandbox-tools.ts             # 1 tool (11 actions) - short-lived containers: exec + files
│   ├── settings-tools.ts            # 1 tool (12 actions) - health, version, cleanup, reload, Traefik, certificate conflicts, panel port, infrastructure health
│   ├── database-tools.ts            # 1 tool (18 actions) - unified DB management + search + logs
│   ├── backup-tools.ts              # 1 tool (8 actions) - DB backup scheduling/triggers
│   ├── volume-backup-tools.ts       # 1 tool (6 actions) - volume-level backup schedules
│   ├── preview-deployment-tools.ts  # 1 tool (4 actions) - PR/branch preview deploys
│   ├── schedule-tools.ts            # 1 tool (6 actions) - cron on app/compose/server/dokploy
│   ├── audit-log-tools.ts           # 1 tool (1 action)  - audit log query with filters
│   ├── environment-tools.ts         # 1 tool (6 actions) - project environments
│   ├── infrastructure-tools.ts      # 1 tool (11 actions) - ports, certs, basic auth
│   ├── mounts-tools.ts              # 1 tool (7 actions) - volume / bind / file mounts
│   ├── ssh-key-tools.ts             # 1 tool (6 actions) - SSH key management
│   ├── registry-tools.ts            # 1 tool (7 actions) - container registries
│   └── destination-tools.ts         # 1 tool (6 actions) - S3-compatible backup destinations
├── types.ts                    # TypeScript types + DB type constants
└── utils/
    ├── formatters.ts           # Markdown output formatters
    └── metrics.ts              # Monitoring agent responses → tables
```

### Key Design Patterns

1. **One tool per category**: Each category is a single tool with an `action` enum parameter. All other params are optional, used based on the action. This minimizes token usage while preserving full API coverage.

2. **tRPC-style API client**: Two methods matching Dokploy's API pattern:
   - `get<T>(path, params?)` → `GET /api/{path}?params` with `x-api-key` header
   - `post<T>(path, body?)` → `POST /api/{path}` with JSON body and `x-api-key` header

3. **Tool modules**: Each `*-tools.ts` exports a `register(server: ToolServer)` function that registers one tool for that category. All registered in `src/index.ts`.

4. **Tool naming**: `dokploy_{category}` with `action` param (e.g., `dokploy_application` action=`deploy`, `dokploy_database` action=`start`)

5. **Saves that replace the whole record**: many of Dokploy's `update` and `save*` endpoints require every field, so a partial body is rejected or resets what it leaves out. A few also fill a missing optional field with a default, such as `enableDockerCleanup` on `server.update`. `saveWhole` in `tool-utils.ts` reads the stored record and fills in what the caller didn't pass. Check the endpoint's `required` list and `default`s in `openapi.json` before adding one.

### Build System: ts-builds + tsdown

- **ts-builds**: Centralized toolchain providing all build scripts
- **tsdown**: Bundler with custom config for dual entry points (index + bin)
- **Version injection**: `__VERSION__` defined at build time from package.json
- **ESM-only output**: `dist/index.js` and `dist/bin.js`
- **TypeScript**: `tsconfig.json` extends `ts-builds/tsconfig`
- **Oxlint and oxfmt**: `oxlint.config.ts` uses the `ts-builds/oxlint-functype` preset; oxfmt uses the shared `ts-builds/oxfmt` style

### Environment Variables

- `DOKPLOY_URL` (required) - Dokploy instance URL
- `DOKPLOY_API_KEY` (required) - API key for authentication
- `TRANSPORT_TYPE` (optional) - `stdio` (default) or `httpStream`
- `PORT` (optional) - HTTP port for httpStream mode (default: 3000)
- `HOST` (optional) - HTTP host for httpStream mode (default: 127.0.0.1)
- `MCP_HTTP_TOKEN` - Bearer token HTTP clients must send (default: a new one, printed at every start). See `src/utils/http-access.ts`
- `HTTP_ALLOWED_ORIGINS`, `HTTP_ALLOWED_HOSTS` - Comma-separated allow-lists for HTTP mode
- `HTTP_ALLOW_UNAUTHENTICATED` - `true` turns the HTTP token off (not recommended)

## Key Files

- `src/index.ts` - Server entry point, registers all 31 tool modules
- `src/bin.ts` - CLI entry point (`npx dokploy-mcp-server`)
- `src/client/dokploy-client.ts` - Dokploy API client with GET/POST
- `src/types.ts` - All TypeScript types + `DB_TYPES` / `DB_ID_FIELDS` constants
- `src/tools/*.ts` - Tool modules (one per API category)
- `src/utils/formatters.ts` - Markdown formatters for API responses
- `test/*.spec.ts` - One spec per tool module, plus client, types, and formatters
- `test/support/tool-harness.ts` - `captureTool` — drives a register fn with a fake server, and checks every request it sends against `openapi.json`
- `test/api-contract.spec.ts` - Runs every action of every tool against `openapi.json`, with every argument and then with each optional one left out. Dokploy drops unknown fields silently and rejects wrong types, and most bodies are untyped, so this is what catches both. It also flags an `update` that leaves out a field Dokploy then resets to a default. It can't see a changed string format or enum, or a path taken only when several arguments are missing together
- `scripts/check-readme.ts` - Fails `validate` when README action lists drift from ACTIONS
- `openapi.json` / `scratch.json` - Fetched API spec dumps; listed in `.prettierignore`, which oxfmt reads, to keep diffs readable
- `tsdown.config.ts` - Custom build config (dual entry, version injection)
- `.env.example` - Environment variable reference

## Tracking a Dokploy release

1. Refresh `openapi.json` with `pnpm openapi:update` against an instance on the new version. Without one, install Dokploy from a checkout of the tag, run its own `pnpm generate:openapi`, and take `paths` and `components.schemas` from the result; `openapi.json` for v0.31.13 was made that way. That script writes its own header, so keep ours (`info`, `servers`, `security`, `externalDocs`, `securitySchemes`), set `info.version`, and add any new tag. The `openapi.json` committed in Dokploy's repo is out of date.
2. Run the tests. The contract checks name each field or endpoint Dokploy dropped, renamed or retyped, and each field it now requires or fills in with a default.
3. Diff the endpoints for additions. Read the route in Dokploy's source before adding an action: what an API key may call, and whether the response can carry secrets.
4. Update the README's "Tracks Dokploy" line and "Tracking Dokploy releases" section.

## Publishing

This server lives in `servers/dokploy` of the `sapientsai/mcp-servers` monorepo; the root CLAUDE.md has the repo-wide rules. Release from the repo root, never with `npm publish`:

```bash
pnpm release dokploy patch|minor|major   # bump, commit, tag dokploy-mcp-server@<version>
git push --follow-tags                   # the tag runs publish.yml
```

`publish.yml` runs this package's `pnpm run ci`, publishes to npm with provenance, then to the MCP Registry. No Docker image is published: a deployment builds `Dockerfile` from the repo root, and `docker-dokploy.yml` smoke-tests it.
