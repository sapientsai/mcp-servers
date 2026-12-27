# dokploy-mcp-server

[![npm version](https://img.shields.io/npm/v/dokploy-mcp-server)](https://www.npmjs.com/package/dokploy-mcp-server)

A comprehensive [Model Context Protocol (MCP)](https://modelcontextprotocol.io/) server for [Dokploy](https://dokploy.com/) - the open-source, self-hosted PaaS. Deploy apps, manage containers, databases, domains, and servers through AI assistants like Claude.

## Why This Server?

> **Tracks Dokploy v0.31.13** (711 API paths). The official `@dokploy/mcp` is still at 0.30.7, built for Dokploy v0.30.x. The official server below was measured on 2026-12-17, and this one on 2026-12-21. On an older Dokploy, the metrics actions, Azure DevOps and S3 without keys don't work; `dokploy-mcp-server@1.14.0` has the metrics actions for v0.31.12.

The [official Dokploy MCP](https://github.com/Dokploy/mcp) generates one tool per API endpoint. Its latest release, `@dokploy/mcp@0.30.7` (published 2026-09-18), exposes 604 tools, one per path in Dokploy's v0.30.x OpenAPI spec. Every one of those schemas loads into the model's context before you ask your first question.

This server hand-curates the same API into **31 tools** (one per category, each taking an `action` enum), covering the deploy-and-operate surface most self-hosters use daily.

### Context cost

|                                    | Official `@dokploy/mcp@0.30.7` | This server `1.15.x` |
| ---------------------------------- | ------------------------------ | -------------------- |
| Tools exposed                      | 604                            | 32 (31 + `info`)     |
| `tools/list` schema payload        | 319,143 bytes                  | 73,737 bytes         |
| Approximate tokens loaded up front | **~80k**                       | **~18k**             |
| Median tool schema                 | 387 bytes                      | 1,726 bytes          |

The official server was measured on 2026-12-17 at `@dokploy/mcp@0.30.7` (still the latest published), and this one on 2026-12-21. Each server was started over stdio, sent `tools/list`, and its serialized tool array counted in bytes (divided by 4 for a rough token estimate).

On a 200k-token context window, the official server spends about 40% of it before you ask anything; this server spends about 9%. The larger median schema here is deliberate: descriptions carry the workflow knowledge that prevents failed calls, such as which service id pairs with which `databaseType`.

### Tracking Dokploy releases

This server updates its tools with each Dokploy release. Against Dokploy v0.31.13, `@dokploy/mcp@0.30.7`:

- **has no tools for the 115 endpoints added since v0.30.7**, such as server security, telemetry providers, sandboxes, high availability and Azure DevOps
- **still offers 8 tools whose endpoints Dokploy has removed**, such as `application-readAppMonitoring`, `server-getServerMetrics` and `ai-get`
- **still offers inputs Dokploy dropped**, such as `appName` on `schedule-create` and `serviceType` on `mounts-update`. Dokploy discards unknown fields without an error, so those values are lost silently

The test suite runs every action against Dokploy's own API spec, with every argument and with each optional one left out. An endpoint or field that Dokploy renames, drops or retypes fails the build once the spec is refreshed. A change to a string's format or allowed values doesn't.

Of those 115 endpoints, this server covers the 57 for running servers and services. It leaves out:

- **Project export and import.** The bundle holds the project's secrets and can be megabytes, and both it and its passphrase would pass through the model's context. Use the Dokploy UI.
- **The one-command server connect flow.** It returns a login token that the Dokploy UI turns into a command. Add a server with `dokploy_server` `create` instead.
- **Dokploy Cloud servers**, which are bought and billed, and endpoints for the signed-in browser user: account deletion, ownership transfer, sign-in requirements, identity checks, analytics and onboarding.
- **One-time admin setup**: adding an Azure DevOps provider, the monitoring agent (its settings hold a token), and allowing S3 without keys. Do these in the Dokploy UI.
- **Hiding repositories from a git provider**, which needs a Dokploy enterprise license.
- **The audit log export**, which is `dokploy_audit_log` `list` with a higher row limit, and settings inside categories this server doesn't cover, such as forward auth.

### Feature Comparison

Tool counts for the official server are per category, taken from its live `tools/list` at `@dokploy/mcp@0.30.7`.

| Category            | Official MCP                  | This Server                   |
| ------------------- | ----------------------------- | ----------------------------- |
| Projects            | 11 tools                      | 1 tool (7 actions)            |
| Applications        | 32 tools                      | 1 tool (31 actions)           |
| Compose             | 31 tools                      | 1 tool (27 actions)           |
| Git Providers       | 32 tools                      | 1 tool (5 actions)            |
| Deployments         | 11 tools (incl. rollback)     | 1 tool (7 actions)            |
| Docker              | 21 tools (incl. disk usage)   | 1 tool (17 actions)           |
| Docker Volumes      | 8 tools                       | 1 tool (8 actions)            |
| Docker Images       | 3 tools                       | 1 tool (3 actions)            |
| Networks            | 9 tools                       | 1 tool (9 actions)            |
| Overview            | 3 tools                       | 1 tool (3 actions)            |
| DNS Providers       | 11 tools                      | 1 tool (11 actions)           |
| Vault Providers     | 7 tools                       | 1 tool (7 actions)            |
| Domains             | 10 tools                      | 1 tool (10 actions)           |
| Redirects           | 4 tools                       | 1 tool (4 actions)            |
| Servers             | 23 tools (incl. Swarm)        | 1 tool (15 actions)           |
| Server Security     | None                          | 1 tool (12 actions)           |
| Telemetry Providers | None                          | 1 tool (10 actions)           |
| Sandbox             | None                          | 1 tool (11 actions)           |
| Settings            | 52 tools                      | 1 tool (12 actions)           |
| Databases           | 94 tools (6 engines)          | 1 tool (18 actions, all 6 DB) |
| Backups             | 12 tools                      | 1 tool (8 actions)            |
| Volume Backups      | 6 tools                       | 1 tool (6 actions)            |
| Preview Deployments | 4 tools                       | 1 tool (4 actions)            |
| Schedules           | 6 tools                       | 1 tool (6 actions)            |
| Audit Log           | 1 tool                        | 1 tool (1 action)             |
| Environments        | 7 tools                       | 1 tool (6 actions)            |
| Infrastructure      | 13 tools (ports, certs, auth) | 1 tool (11 actions)           |
| Mounts              | 6 tools                       | 1 tool (7 actions)            |
| SSH Keys            | 7 tools                       | 1 tool (6 actions)            |
| Registries          | 7 tools                       | 1 tool (7 actions)            |
| Destinations        | 6 tools                       | 1 tool (6 actions)            |
| **Total**           | **437 tools**                 | **31 tools**                  |

Key advantages:

- **Minimal token usage** - 437 endpoints' worth of surface, plus what v0.31 added, in 31 tools, for under a quarter of the context
- **Unified database tool** - One tool handles all 6 database types (postgres, mysql, mariadb, mongo, redis, libsql) via `dbType` + `action` params
- **Curated descriptions** - Each tool documents which parameters pair with which action, so calls succeed on the first try
- **Action-based design** - Each tool has an `action` enum parameter; other params are optional based on action

### When to use the official server instead

Of the official server's 604 tools, 437 fall inside the categories above; the remaining 167 have no equivalent here:

- **Notifications** (41 tools) - email, Slack, Discord, Telegram, Gotify webhooks
- **Users, organizations, roles, SSO** (67 tools) - user management, organizations, custom roles, SSO, SCIM, forwardAuth
- **AI providers** (14 tools) - Dokploy's own LLM integration for log analysis and compose generation
- **Cluster** (4 tools: adding and removing Swarm nodes), **patch** (12), **tags** (8), **admin** (1)
- **Dokploy Cloud commercial features** (20 tools) - Stripe billing, license keys, whitelabeling

If your workflow needs any of those, use the official server, or run both.

## Installation

Needs Node.js 24 or later, and a Dokploy API key (in Dokploy, Settings → Profile → API/CLI Keys; a member sees that card only with the "Access to API/CLI" permission). The key acts as the user who made it, so some actions, such as `infrastructureHealth`, need an owner's or admin's key.

It is also listed in the [MCP Registry](https://registry.modelcontextprotocol.io) as `io.github.sapientsai/dokploy-mcp-server`.

### Claude Desktop / Claude Code

Add to your MCP configuration:

```json
{
  "mcpServers": {
    "dokploy": {
      "command": "npx",
      "args": ["-y", "dokploy-mcp-server"],
      "env": {
        "DOKPLOY_URL": "https://dokploy.example.com",
        "DOKPLOY_API_KEY": "your-api-key"
      }
    }
  }
}
```

### Cursor

Add to `.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "dokploy": {
      "command": "npx",
      "args": ["-y", "dokploy-mcp-server"],
      "env": {
        "DOKPLOY_URL": "https://dokploy.example.com",
        "DOKPLOY_API_KEY": "your-api-key"
      }
    }
  }
}
```

### Docker

Build the image from `servers/dokploy/Dockerfile`, with the root of the [sapientsai/mcp-servers](https://github.com/sapientsai/mcp-servers) monorepo as the build context. It serves MCP over HTTP at `/mcp`, with a health check at `/health`.

```bash
# at the repo root, on main or on a dokploy-mcp-server@<version> release tag
docker build -f servers/dokploy/Dockerfile -t dokploy-mcp-server .
docker run -e DOKPLOY_URL=https://dokploy.example.com \
           -e DOKPLOY_API_KEY=your-api-key \
           -e MCP_HTTP_TOKEN=your-secret-token \
           -p 127.0.0.1:3000:3000 \
           dokploy-mcp-server
```

Then point your MCP client at `http://localhost:3000/mcp`, with the header `Authorization: Bearer your-secret-token`. To let other machines connect, publish the port as `-p 3000:3000`. On Dokploy, use the Dockerfile build type with Dockerfile path `servers/dokploy/Dockerfile` and the repo root as the build context.

No image is published any more. The images already on `ghcr.io/sapientsai/dokploy-mcp-server` stay, but get no new versions.

## Environment Variables

| Variable                     | Required | Default        | Description                                                                                                |
| ---------------------------- | -------- | -------------- | ---------------------------------------------------------------------------------------------------------- |
| `DOKPLOY_URL`                | Yes      | -              | Your Dokploy instance URL                                                                                  |
| `DOKPLOY_API_KEY`            | Yes      | -              | API key from Settings → Profile → API/CLI Keys                                                             |
| `TRANSPORT_TYPE`             | No       | `stdio`        | Transport mode: `stdio` or `httpStream`                                                                    |
| `PORT`                       | No       | `3000`         | HTTP port (httpStream mode only)                                                                           |
| `HOST`                       | No       | `127.0.0.1`    | HTTP host (httpStream mode only). The Docker image sets `0.0.0.0`                                          |
| `MCP_HTTP_TOKEN`             | No       | -- (generated) | Bearer token HTTP clients must send. Unset = a new one, printed at every start                             |
| `HTTP_ALLOWED_ORIGINS`       | No       | --             | Comma-separated web origins whose pages may call the HTTP server                                           |
| `HTTP_ALLOWED_HOSTS`         | No       | --             | Comma-separated host names the HTTP server answers to. Unset with a token = any                            |
| `HTTP_ALLOW_UNAUTHENTICATED` | No       | `false`        | `true` turns the HTTP token off. Not recommended                                                           |
| `LOG_LEVEL`                  | No       | `info`         | Level of the JSON log on stderr (`trace`, `debug`, `info`, `warn`, `error`, `fatal`, or `silent` for none) |

### HTTP access

HTTP mode requires a bearer token. stdio, the default, needs none.

- **Set a token:** `MCP_HTTP_TOKEN=$(openssl rand -hex 32)`. Without one, the server creates a new token at every start and prints it to stderr.
- **Send it:** `Authorization: Bearer <token>` on every request to `/mcp`. A request without it gets 401, and a wrong token gets 403. `/health` stays open for health checks.
- **Browser clients:** list each web origin in `HTTP_ALLOWED_ORIGINS`, such as `http://localhost:6274`. No website may call the server by default.
- **Turn the token off:** `HTTP_ALLOW_UNAUTHENTICATED=true`. Anyone who can reach the port can then deploy, change and delete your apps. Requests must still name localhost or a host in `HTTP_ALLOWED_HOSTS`.

## Tools (31)

Each tool uses an `action` enum to select the operation. Parameters are optional and used based on the chosen action.

### `dokploy_project` (7 actions)

Actions: `list | get | create | update | remove | duplicate | reassign`

Manage projects. `list` and `get` return nested environments with their applications, composes, and databases (with names, IDs, and status), so you can discover service IDs without extra calls. `create` requires `name`. `update` requires `projectId` + fields. `remove` requires `projectId`. `duplicate` requires `sourceEnvironmentId` + `name`. `reassign` (admin only) hands projects, environments and services to another member: `userId` plus any of `projectIds`, `environmentIds` and `services` (`[{ id, type }]`).

**Reading the status label.** Dokploy's status enum is `idle | running | done | error`, rendered as `[IDLE]`, `[RUNNING]`, `[DONE]`, `[ERROR]`. It describes the **deployment**, not live container state — `[DONE]` means the last deploy finished, and `[IDLE]` means nothing has run, neither of which implies a container is up right now. Check `dokploy_docker` `getContainers` for what is actually running.

### `dokploy_application` (31 actions)

Actions: `create | get | update | move | deploy | start | stop | delete | markRunning | refreshToken | cleanQueues | killBuild | cancelDeployment | reload | saveEnvironment | setEnvVars | getEnvKeys | getEnvValuesUnsafe | saveBuildType | traefikConfig | readMonitoring | readLogs | search | deployNginxQuickstart | highAvailabilityStatus | highAvailabilityReplicas | setHighAvailability | rebalanceHighAvailability | setSource | disconnectSource | clearDeployments`

Full application lifecycle. Most actions require `applicationId`. `create` requires `name` + `environmentId`. `deploy` supports `redeploy` flag. `readMonitoring` requires `applicationId`, takes an optional `range` (`1h | 12h | 24h | 7d | 30d`, default `1h`), and needs Dokploy v0.31.13+ with its monitoring agent set up. `search` finds applications by `q`/`name`/`appName`/`repository`/`owner`/`dockerImage`/`projectId`/`environmentId`, with `limit` (1–100, default 20) and `offset`; the reply flags a truncated page. `deployNginxQuickstart` takes `environmentId` (+ optional `serverId`) and creates and deploys a "Hello World" nginx demo app on a generated traefik.me domain — Dokploy's onboarding smoke test.

**Env handling.** `get` returns a masked env summary (count only) — never the values. Three actions cover the rest:

- `setEnvVars` — granular merge inside the server. Pass `set` (KEY=VALUE per line, upsert) and/or `unset` (array of KEY names). The read-modify-write happens server-side; the tool result is a masked confirmation listing only the changed key names. No untouched-key values ever enter the transcript.
- `getEnvKeys` — returns KEY names only, sorted. Safe to read.
- `getEnvValuesUnsafe` — **unsafe escape hatch** that returns the full `KEY=VALUE` blob. Use only when you genuinely need the values; the output is in the tool transcript and any retained agent logs.
- `saveEnvironment` — full-replace, kept for explicit blob-set workflows.

`saveEnvironment` and `setEnvVars` write through one Dokploy endpoint that also replaces the application's build args, build secrets and "create env file" setting. Both actions read the application first and send those back unchanged, so an env write leaves them alone. If Dokploy does not return the stored build args or build secrets, the write fails instead of clearing them. Pass `buildArgs`, `buildSecrets` (KEY=VALUE per line, full replace, `""` clears) or `createEnvFile` to change them; `saveEnvironment` without `env` changes only those.

**Where it builds from.** `setSource` takes `sourceType` and one set of names for every git provider, and maps them onto that provider's fields:

- `github` / `gitlab` / `bitbucket` / `gitea` / `azure-devops` → `owner` + `repository` + `branch` + `providerId`. On Azure DevOps (Dokploy v0.31.13+) `owner` is the project. GitLab also needs `gitlabProjectId` + `gitlabPathNamespace`; Bitbucket takes `repositorySlug`. `dokploy_git_provider` lists all of these.
- `git` → `customGitUrl` + `branch` (+ `customGitSSHKeyId` for a private repo)
- `docker` → `dockerImage` (+ `registryUsername`, `registryPassword`, `registryUrl` for a private image; the password is never echoed)

Leaving the registry login out for `docker` clears a stored one. All of them take `buildPath`, `watchPaths` and `enableSubmodules`; GitHub also takes `triggerType` (`push | tag`). The new source is built on the next deploy.

`disconnectSource` clears every git provider field, but Dokploy leaves the source as GitHub with no repository, so run `setSource` before the next deploy. It refuses an application built from a Docker image or an upload. `clearDeployments` deletes every deployment log file, the latest one too; the deployment records stay. `get` shows the ports and basic auth users (never passwords) that `dokploy_infrastructure` edits by ID.

**Rollbacks.** With `update` setting `rollbackActive: true` and a `rollbackRegistryId` (`dokploy_registry`), each deploy keeps its image in that registry, and `dokploy_deployment` `rollback` can go back to it.

`buildType`: `dockerfile | heroku_buildpacks | paketo_buildpacks | nixpacks | static | railpack`. `saveBuildType` also takes `dockerfile`, `dockerContextPath`, `dockerBuildStage`, `publishDirectory`, `herokuVersion`, `railpackVersion` and `isStaticSpa`, and keeps the stored value of whatever you leave out.

**Resource limits.** `update` takes `memoryLimit` and `shmSize` in bytes and `cpuLimit` in nano-CPUs (2000000000 is 2 CPUs). `logDriverSwarm` is Docker's own shape, `{ Name, Options }`. `null` clears `shmSize` and `logDriverSwarm`.

**High availability** (Swarm, Dokploy v0.31.12+). `highAvailabilityStatus` shows what is on and which checks block turning it on. `setHighAvailability` takes `enabled` and `workersOnly`; `workersOnly` goes back to false whenever you leave it out. `highAvailabilityReplicas` shows where each replica runs, and `rebalanceHighAvailability` spreads them again.

### `dokploy_compose` (27 actions)

Actions: `create | get | update | delete | deploy | start | stop | move | loadServices | loadMounts | getDefaultCommand | cancelDeployment | cleanQueues | killBuild | refreshToken | saveEnvironment | setEnvVars | getEnvKeys | getEnvValuesUnsafe | readLogs | search | setSource | disconnectSource | clearDeployments | templates | deployTemplate | convertedCompose`

Docker Compose management. Most actions require `composeId`. `create` requires `name` + `environmentId`. `deploy` takes optional `redeploy` and `freshVolumes` — **`freshVolumes` runs `docker compose down --volumes` first, deleting the service's volume data** (docker-compose type only). `loadMounts` requires `serviceName`. `cancelDeployment`/`cleanQueues`/`killBuild`/`refreshToken` require `composeId`. `search` takes the same query fields as `dokploy_application`.

**Env handling.** Same shape as `dokploy_application`: `get` returns a masked summary, `setEnvVars` merges, `getEnvKeys` lists key names, `getEnvValuesUnsafe` is the escape hatch, `saveEnvironment` full-replaces. `saveEnvironment` without `env` keeps the stored env, so it can change `createEnvFile` alone; `env: ""` clears it.

**Where it builds from.** `setSource` works as on `dokploy_application`, for `github | gitlab | bitbucket | gitea | azure-devops | git`, with `composePath` in place of `buildPath`. For an inline file, `update` with `sourceType: raw` and `composeFile`. `disconnectSource` (refused for an inline file) and `clearDeployments` work as on applications.

**Templates.** `templates` lists Dokploy's ready-made services, filtered by `q` or `tag` (50 lines unless you pass `limit`). `deployTemplate` takes `templateId` + `environmentId` (+ `serverId`) and creates the service with the template's generated env, mounts and domains; it doesn't deploy it, and its env stays out of the reply.

**Isolation.** `update` with `isolatedDeployment: true` deploys the service on a network of its own, with its appName added to service and volume names. `convertedCompose` shows the compose file with Dokploy's domain labels, as `deploy` runs it; it can hold inline secrets.

### `dokploy_git_provider` (5 actions)

Actions: `list | repositories | branches | testConnection | remove`

The GitHub, GitLab, Bitbucket, Gitea and Azure DevOps (Dokploy v0.31.13+) providers connected to Dokploy, for finding what `setSource` needs. Connecting a provider happens in Dokploy's UI, because each one needs an OAuth app, a GitHub App or an access token.

- `list` shows each provider's name, type, `providerId` (for `setSource`) and `gitProviderId` (for `remove`), and whether it is set up. Dokploy leaves the tokens out of this answer.
- `repositories` takes `providerType` + `providerId`, and optionally `q` and `limit` (default 100). Each line gives `owner` and `repository`, plus `gitlabProjectId` and `gitlabPathNamespace` for GitLab and `repositorySlug` for Bitbucket.
- `branches` takes `providerType` + `providerId` + `owner` + `repository`, plus `gitlabProjectId` for GitLab (Dokploy returns no branches without it) and `repositorySlug` for Bitbucket.
- `testConnection` takes `providerType` + `providerId`. `remove` takes `gitProviderId`, and services built from that provider can no longer pull.

### `dokploy_database` (18 actions)

Actions: `create | get | update | move | start | stop | deploy | rebuild | remove | reload | changeStatus | saveEnvironment | setEnvVars | getEnvKeys | getEnvValuesUnsafe | saveExternalPort | search | readLogs`

Unified database management. All actions require `dbType` (`postgres | mysql | mariadb | mongo | redis | libsql`); most also require `databaseId`. `create` baseline: `dbType` + `name` + `environmentId` + `databasePassword`.

**Env handling.** Same shape as `dokploy_application`: `get` returns a masked summary, `setEnvVars` merges (works for every engine), `getEnvKeys` lists key names, `getEnvValuesUnsafe` is the escape hatch.

Per-engine extras:

- `postgres` / `mysql` / `mariadb` — also require `databaseName` + `databaseUser`. `mysql`/`mariadb` accept `databaseRootPassword`.
- `mongo` — requires `databaseUser` (no `databaseName`).
- `redis` — only `databasePassword`.
- `libsql` — requires `appName` + `dockerImage` + `sqldNode` (`primary | replica`); accepts `sqldPrimaryUrl` + `enableNamespaces`.

`changeStatus` uses `applicationStatus` (`idle | running | done | error`). `saveExternalPort` takes `externalPort`, and `null` closes the port. `search` covers every engine except `libsql`, which has no search endpoint — locate libsql databases via `dokploy_project` or `dokploy_environment`. `readLogs` works for every engine and takes `tail`, `since` and `search` like the application's.

### `dokploy_domain` (10 actions)

Actions: `create | list | get | update | delete | toggleEnable | generate | canGenerateTraefikMe | validate | restriction`

Domain/DNS management. `create` requires `host` + `applicationId`|`composeId` (and `serviceName` for compose domains). Enums: `certificateType` (`letsencrypt | none | custom`), `domainType` (`compose | application | preview`). `validate` requires `domain` and optionally takes `serverId` to check DNS against that server's IPs (Dokploy v0.30.8 replaced the old `serverIp` field).

`update` accepts `enabled` to set the domain's enable flag to a known value. `toggleEnable` flips that flag without reporting the result — the API returns an undescribed body — so prefer `update` when you need a deterministic end state. A domain can't be moved to another service.

`restriction` shows the host patterns this API key's role is limited to, and whether HTTPS is required.

### `dokploy_redirects` (4 actions)

Actions: `create | update | remove | get`

URL redirect rules on an application, expressed as Traefik regex/replacement pairs. `create` requires `regex` + `replacement` + `permanent` + `applicationId`. `update` requires `redirectId` + any of `regex`, `replacement` and `permanent`. `remove`/`get` require `redirectId`. Changes take effect only after the application is redeployed.

### `dokploy_environment` (6 actions)

Actions: `create | get | list | update | remove | duplicate`

Project environment management. `create` requires `projectId` + `name`. `list` requires `projectId`.

### `dokploy_server` (15 actions)

Actions: `list | get | create | update | remove | count | publicIp | getMetrics | containerMetrics | getServices | setupLog | swarmNodes | swarmNodeInfo | swarmServices | swarmContainerStats`

Server management. `create` requires `name` + `ipAddress` + `port` + `username` + `sshKeyId` + `serverType` (`deploy | build`). `getServices` requires `serverId` and lists the applications, compose services and databases deployed there — check it before removing a server. `update` requires `serverId` + only the fields to change. `setupLog` requires `serverId` and returns the status and output of its last setup run, with Swarm join tokens removed.

**Metrics**, from Dokploy's monitoring agent (Dokploy v0.31.13+; set it up in the Dokploy UI). `getMetrics` shows a server's CPU, memory, disk and network over a `range` (`1h | 12h | 24h | 7d | 30d`, default `1h`). `containerMetrics` shows the latest usage of every container there. Both take an optional `serverId` and otherwise read Dokploy's own host.

**Swarm**, read-only. Each takes an optional `serverId` and otherwise reads Dokploy's own host. `swarmNodes` lists the nodes with their role, state and availability, and `swarmNodeInfo` inspects one by `nodeId`. `swarmServices` lists the services the Swarm runs, and `swarmContainerStats` shows CPU, memory and network per container. Adding and removing nodes is left to the Dokploy UI.

### `dokploy_server_security` (12 actions)

Actions: `fail2banStatus | configureFail2ban | setFail2banEnabled | banIp | unbanIp | sshSecurity | updateSshSettings | removeAuthorizedKey | exposedPorts | pendingUpdates | activity | disconnectSession`

Security of a remote server, run over its SSH key (Dokploy v0.31+). Every action requires `serverId`.

- `configureFail2ban` replaces the whole config, so it needs `bantime`, `findtime`, `maxretry` and `ignoreip`. Times are in seconds, and a `bantime` of -1 bans for good. It also installs fail2ban when that is missing, so run it before `banIp`.
- `unbanIp` requires `jail` + `ip`. `disconnectSession` requires `terminal` (such as `pts/0`, from `activity`), and bans an `ip` too when you pass one.
- `updateSshSettings` needs all of `passwordAuthentication`, `permitRootLogin` (`yes | prohibit-password | no`) and `maxAuthTries`.

**`updateSshSettings`, `removeAuthorizedKey` and `banIp` can lock you or Dokploy out of the server.** Run `sshSecurity` first, and keep the key Dokploy connects with.

### `dokploy_telemetry_provider` (10 actions)

Actions: `list | get | availableTypes | create | update | remove | testConnection | serverStatus | deployOnServer | removeOnServer`

Ships container logs and metrics to an outside service (Dokploy v0.31+). `providerType`: `loki | datadog | betterstack | elasticsearch | splunk_hec | aws_cloudwatch | prometheus_remote_write | new_relic | influxdb`. `availableTypes` lists the credential fields and `signals` (`logs`, `metrics`) each one takes.

`create` requires `name` + `providerType` + `signals`, plus that type's `endpoint`, `apiKey`, `apiSecret` or `extraConfig`. `update` changes only the fields you pass. `testConnection` takes a saved `telemetryProviderId`, or the same fields as `create` to check them before saving.

`deployOnServer` sends `providerIds` to one server, or to the Dokploy host without a `serverId`, and **replaces** that server's whole selection. Credentials are never rendered into tool output.

### `dokploy_sandbox` (11 actions)

Actions: `templates | list | get | create | exec | listFiles | readFile | writeFile | setTimeout | kill | remove`

Short-lived containers for running code (Dokploy v0.31.12+). `create` requires `template` (see `templates`) or any Docker `image`. By default a sandbox gets 1 CPU, 512 MB, no outbound network, 5 idle minutes and at most 24 hours. `networkMode: internet` allows outbound access, which installing packages needs.

`exec` runs a shell command and returns its exit code, stdout and stderr. `timeoutMs` is the idle limit on `create` and `setTimeout` (10 seconds to 24 hours), and the command's own limit on `exec` (1 second to 10 minutes). `readFile` cuts its output at 100,000 characters. `kill` stops the sandbox and its files are lost; `remove` deletes it.

### `dokploy_backup` (8 actions)

Actions: `create | get | update | remove | listFiles | listFilesByBackup | getDownloadUrl | manualBackup`

Backup scheduling and triggers. `create` requires `schedule` + `prefix` + `destinationId` + `database` + `databaseType`. Provide the **one** service id matching the engine:

- `databaseType: postgres` → `postgresId`
- `databaseType: mysql` → `mysqlId`
- `databaseType: mariadb` → `mariadbId`
- `databaseType: mongo` → `mongoId`
- `databaseType: libsql` → `libsqlId`
- `databaseType: web-server` → no service id (backs up the Dokploy server itself)
- Backing up a DB inside a compose stack → `composeId` + `serviceName` + the engine as `databaseType`

`create` and `update` also accept `includeEncryptionKey`, which stores the database encryption key alongside the backup. `update` takes `backupId` + only the fields to change.

`manualBackup` requires `backupId` + `backupType`:

- `postgres | mysql | mariadb | mongo | libsql` — individual DB backups
- `compose` — whole-stack backup
- `webServer` — Dokploy server backup

`listFilesByBackup` lists the files one `backupId` has written. `getDownloadUrl` (`backupId` + `fileName`) returns a link that downloads that backup for 15 minutes without a login, so treat it as a secret.

### `dokploy_volume_backup` (6 actions)

Actions: `create | update | remove | get | list | runManually`

Scheduled volume-level backups, taken with rclone. Distinct from `dokploy_backup`, which takes DB-native dumps.

`create` requires `name` + `volumeName` + `prefix` + `cronExpression` + `destinationId`, and accepts `serviceType` with the matching `*Id`, plus `keepLatestCount`, `enabled`, and `turnOff` (stops the service for the backup window). `volumeName` must match `^[a-zA-Z0-9][a-zA-Z0-9_.-]*$` — it is validated before the request is sent. `update` takes `volumeBackupId` plus only the fields to change. `remove`/`get` take `volumeBackupId`. `list` requires `id` (the parent service id) + `volumeBackupType`. `runManually` triggers a backup immediately from `volumeBackupId`.

### `dokploy_deployment` (7 actions)

Actions: `list | queueList | killProcess | readLogs | remove | rollback | removeRollback`

Deployment tracking. `list` requires `applicationId`|`composeId`|`serverId`|`type`+`id`. `type` enum: `application | compose | server | schedule | previewDeployment | backup | volumeBackup` (database deployments are listed via the database resource itself, not this endpoint). `queueList` requires `applicationId`. `killProcess` requires `deploymentId`. `readLogs` reads a single deployment's log file. `remove` deletes a deployment record.

`rollback` takes a `rollbackId` and puts the application back on the image that deployment saved, with the env, mounts and ports it had then. `list` shows a rollback ID on each deployment that has one; they only exist once the application has rollbacks turned on (see `dokploy_application`). `removeRollback` deletes one.

### `dokploy_preview_deployment` (4 actions)

Actions: `list | get | remove | redeploy`

Per-PR and per-branch preview deploys hanging off a parent application. `list` requires `applicationId`. `get`/`remove`/`redeploy` require `previewDeploymentId`; `redeploy` optionally takes `title` and `description` for the deploy record.

### `dokploy_schedule` (6 actions)

Actions: `create | update | remove | get | list | runManually`

Cron schedules that run commands against an application, a compose service, a server, or the Dokploy server itself. `create` requires `name` + `cronExpression` + `command`, plus `scheduleType` and its matching id; it also accepts `shellType` (`bash | sh`), `script` for multi-line commands, and `timezone`. `list` requires `id` (the parent id, or `dokploy-server`) + `scheduleType`. `runManually` fires a schedule immediately from `scheduleId`.

`scheduleType`: `application | compose | server | dokploy-server`.

### `dokploy_docker` (17 actions)

Actions: `getContainers | restartContainer | startContainer | stopContainer | killContainer | removeContainer | getConfig | findContainers | listContainerFiles | readContainerFile | writeContainerFile | deleteContainerFile | getEvents | getServerHealth | getDiskUsage | getBuildCache | pruneBuildCache`

Docker daemon management. Every action accepts an optional `serverId` to target a remote server.

**Containers.** The lifecycle actions (`restart`/`start`/`stop`/`kill`/`removeContainer`) and `getConfig` take `containerId`. `findContainers` requires `appName` + `method` (`match | label | stack | service`). For `method=match`, `appType` accepts `stack | docker-compose`. For `method=label`, `type` is **required** and accepts `standalone | swarm` (the API rejects without it).

**Container files.** `listContainerFiles`, `readContainerFile`, `writeContainerFile`, and `deleteContainerFile` take `containerId` + `path` (absolute, inside the container); `writeContainerFile` also takes `content`. `readContainerFile` truncates its output at 100,000 characters. `writeContainerFile` writes into the **running** container — the change is lost on redeploy unless the path lives on a mount.

**Observability.** `getEvents` takes `minutes` (1–1440, default 15). `getServerHealth` takes `sinceHours` (1–168).

**Disk.** `getDiskUsage` is `docker system df` — it covers containers, volumes, images, and build cache, so start here when hunting space. `getBuildCache` details the cache; `pruneBuildCache` clears it (the same effect as `dokploy_settings` `clean` with `cleanType=dockerBuilder`).

### `dokploy_docker_volume` (8 actions)

Actions: `getVolumes | getVolumesSize | getVolumeConfig | removeVolume | listVolumeFiles | readVolumeFile | writeVolumeFile | deleteVolumeFile`

Docker volume management and volume file access. Every action accepts an optional `serverId`. `getVolumeConfig` and `removeVolume` take `volumeName`; the file actions take `volumeName` + `path`, and `writeVolumeFile` also takes `content`. `readVolumeFile` truncates at 100,000 characters. `removeVolume` destroys the volume's data — take a `dokploy_volume_backup` first. Unlike a write into a running container, a volume write survives redeploys.

### `dokploy_docker_image` (3 actions)

Actions: `getImages | getImageConfig | removeImage`

Docker image inventory. `getImageConfig` takes `imageRef` (`nginx:latest` or an image ID). `removeImage` requires **all three** of `repository`, `tag`, and `id` — read them off `getImages` — plus optional `force`. Disk usage and build cache live in `dokploy_docker` (`getDiskUsage`, `getBuildCache`, `pruneBuildCache`).

### `dokploy_network` (9 actions)

Actions: `list | get | create | remove | recreate | resync | inspect | import | networksToSync`

Docker network management. `create` requires `name` and accepts `driver` (`bridge | overlay`), `internal`, `attachable`, `enableIPv4`, `enableIPv6`, `mtu` (68–65535), `ipam`, and `serverId`. `get`, `inspect`, `remove`, `recreate`, and `resync` take `networkId` — `recreate` drops and re-adds the network, so attached services are briefly disconnected; `resync` re-reads the network from Docker and refreshes Dokploy's stored record without touching the network. `networksToSync` lists networks that exist on the Docker host but are not yet tracked by Dokploy; `import` brings them in by `names`. Attach networks to workloads via `dokploy_application` `update` `networkIds`, or `dokploy_compose` `update` `serviceNetworks`.

### `dokploy_overview` (3 actions)

Actions: `services | backups | domains`

Read-only rollups spanning every project — no parameters. Use these to orient before drilling in: `services` lists every application, compose service, and database with its status; `backups` every configured backup and schedule; `domains` every domain and what it points at. Dokploy's OpenAPI spec does not describe these response bodies, so the tool renders them as JSON.

**Prefer this over `search` for inventory.** Dokploy's search index is narrower than the project tree — on a test instance holding 1 application and 14 compose services, `application.search` reported 0 matches and `compose.search` reported 5. The `search` actions on `dokploy_application`, `dokploy_compose`, and `dokploy_database` are for finding a service you already know exists; `dokploy_overview` and `dokploy_project` are for enumerating what is there.

### `dokploy_infrastructure` (11 actions)

Actions: `createPort | updatePort | deletePort | createAuth | updateAuth | deleteAuth | listCerts | getCert | createCert | updateCert | removeCert`

Ports, basic auth, and SSL certificates. `createPort` uses `tcp` and `ingress` unless you pass `protocol` or `publishMode`. `updatePort` takes `portId` and `updateAuth` takes `securityId` (both shown by `dokploy_application` `get`); each keeps the stored value of whatever you leave out, and `updateAuth` never echoes a password. `updateCert` takes `certificateId` and any of `name`, `certificateData` and `privateKey`.

### `dokploy_mounts` (7 actions)

Actions: `create | update | remove | get | listByServiceId | allNamedByApplicationId | readFile`

Volumes, bind mounts, and file mounts attached to a service. `create` requires `type` + `mountPath` + `serviceId` + `serviceType`, then one field per type: `volumeName` for a volume, `hostPath` for a bind, `filePath` + `content` for a file. `update` takes `mountId` plus any of `type`, `mountPath`, `volumeName`, `hostPath`, `filePath`, `content`; a mount cannot be moved to another service. `remove`/`get` take `mountId`. `listByServiceId` requires `serviceType` + `serviceId`. `allNamedByApplicationId` lists named volumes for an `applicationId`. `readFile` returns what a file mount holds on disk, which often includes secrets.

`serviceType`: `application | postgres | mysql | mariadb | mongo | redis | compose | libsql`.

Mount changes require a redeploy of the parent service to take effect.

### `dokploy_ssh_key` (6 actions)

Actions: `create | list | get | update | remove | generate`

SSH key management for git-based deployments. `create` requires `name` + `privateKey` + `publicKey`; the organization comes from the API key. `get` requires `sshKeyId`. `update` requires `sshKeyId`, optional `name`, `description`, `lastUsedAt`. `remove` requires `sshKeyId`. `generate` uses `type` (rsa|ed25519).

### `dokploy_registry` (7 actions)

Actions: `list | get | create | update | remove | test | testById`

Container registries for pulling private images. `create` requires `registryName` + `username` + `password` + `registryUrl`; `registryType` defaults to `cloud`. `get`/`remove` require `registryId`, `update` takes `registryId` + fields. `test` checks credentials without persisting them; `testById` tests a saved registry by `registryId`, optionally against a `serverId`.

### `dokploy_destination` (6 actions)

Actions: `list | get | create | update | remove | test`

S3-compatible destinations that backups are written to. `create` requires `name` + `bucket` + `region` + `endpoint`, and `accessKey` + `secretAccessKey`. On a self-hosted Dokploy v0.31.13+, the organization owner can leave both keys out to use the server's own IAM role, once that is allowed in Dokploy's S3 destination settings. It accepts `provider` and `additionalFlags` (passed to rclone). `encryptionEnabled` + `encryptionKey` (16 characters or more) encrypt the backups. Dokploy won't change the key once it is set, and the backups can't be read without it, so keep a copy. `get`/`remove` require `destinationId`, `update` takes `destinationId` + only the fields to change. `test` validates the same fields as `create` without saving.

### `dokploy_audit_log` (1 action)

Actions: `list`

Query the Dokploy audit trail. Every filter is optional: `userId`, `userEmail`, `resourceName`, `auditAction`, `resourceType`, `from`/`to` (ISO timestamps), `limit` (default 50, max 500), and `offset`.

`auditAction`: `create | update | delete | deploy | cancel | redeploy | login | logout | download`.

`resourceType`: `project | service | environment | deployment | user | customRole | domain | certificate | registry | server | sshKey | gitProvider | notification | settings | session`.

The wire-level query parameter is named `action`; this tool exposes it as `auditAction` so it does not collide with the `action` discriminator every tool uses.

### `dokploy_dns_provider` (11 actions)

Actions: `list | get | create | update | remove | testConnection | listZones | listRecords | createRecord | updateRecord | deleteRecord`

DNS provider credentials plus zone and record management. `config` is discriminated on `providerType`: `cloudflare` (`apiToken`), `route53` (`accessKeyId`, `secretAccessKey`), `porkbun` (`apiKey`, `secretApiKey`), `infomaniak` (`apiToken`), or `ovh` (`applicationKey`, `applicationSecret`, `consumerKey`, optional `endpoint`, default `ovh-eu`, and optional `zone`). `update` requires `dnsProviderId` + `name` + `config` — the API **replaces** the provider rather than patching it, so a rename means re-sending the credentials. `testConnection` takes either a saved `dnsProviderId` or a raw `config` to check credentials before saving.

Records: `listZones` (`dnsProviderId`), `listRecords` (`+ zoneId`), `createRecord`/`updateRecord` (`+ type`, `recordName`, `content`, optional `ttl` and `proxied`, plus `recordId` for update), `deleteRecord` (`+ recordId`). `type` accepts `A`, `AAAA`, `CNAME`, `MX`, `TXT`, `NS`, `SRV`, `CAA`, or `PTR`. `proxied` only takes effect on Cloudflare. Note `recordName` is the DNS record name — it maps to the API's `name` field, kept distinct here from the provider's `name`.

Provider reads return id, name, and `providerType` only; stored credentials are never rendered into tool output.

### `dokploy_vault_provider` (7 actions)

Actions: `list | get | create | update | remove | testConnection | listSecretNames`

External secret-manager configuration. `config` is discriminated on `providerType` across eight backends: `hashicorp`, `infisical`, `aws` (Secrets Manager), `aws-parameter-store` (optional `parameterPath`, must start with `/`), `doppler`, `azure`, `scaleway`, `phase` (`token`, `appId`, `env`, optional `path` and `apiUrl`). `assignments` is `[{ projectId, environmentIds? }]` naming the Dokploy projects the vault serves.

Watch the overloaded field name: `infisical.projectId` and `scaleway.projectId` are that provider's own project ID, **not** the Dokploy `projectId` used in `assignments`.

`update` requires all four of `vaultProviderId`, `name`, `config`, and `assignments` — like the DNS provider, the API replaces rather than patches, so run `get` first to recover the current name and assignments.

`listSecretNames` (`vaultProviderId` + `projectId`, optional `environmentId`) returns secret **names only**. Dokploy exposes no API to read a secret's value, and provider credentials are never echoed back — the same rule the env tools follow.

### `dokploy_settings` (12 actions)

Actions: `health | version | ip | clean | reload | traefikOverview | updateTraefik | certificateConflicts | fixCertificateConflicts | panelPortStatus | setPanelPort | infrastructureHealth`

System settings. `clean` uses `cleanType` — server-scoped: `all | images | volumes | stoppedContainers | dockerBuilder | dockerPrune` (honor `serverId`); global: `deploymentQueue | sshPrivateKey`. `reload` uses `reloadTarget` (`server | traefik`); `serverId` is honored for `traefik`.

- **Traefik.** `traefikOverview` shows its version, state and any running or failed update. `updateTraefik` moves an outdated one to Dokploy's recommended version and restarts it. Both take an optional `serverId`.
- **Certificates.** `certificateConflicts` lists hosts whose old Let's Encrypt certificate hides the one configured now. `fixCertificateConflicts` deletes those old certificates for the `hosts` you name and restarts Traefik, which drops open connections.
- **Panel port.** `setPanelPort` with `enabled` opens or closes the panel's port 3000. Closing it needs a domain on the panel, and `DOKPLOY_URL` has to use that domain. The panel may restart.
- **Infrastructure health.** `infrastructureHealth` checks Dokploy's own Postgres and Traefik. Dokploy answers it only for an owner's or admin's API key.

## Usage Examples

### Deploy an application

```
"Deploy my web app" → dokploy_application { action: "deploy", applicationId: "app-123" }
```

### Start a PostgreSQL database

```
"Start the postgres database" → dokploy_database { action: "start", dbType: "postgres", databaseId: "db-456" }
```

### Check system health

```
"Is Dokploy healthy?" → dokploy_settings { action: "health" }
```

### List all containers

```
"What containers are running?" → dokploy_docker { action: "getContainers" }
```

### Build an application from a GitLab repo

```
"Build the web app from our GitLab repo"
→ dokploy_git_provider { action: "list" }                                          # providerId
→ dokploy_git_provider { action: "repositories", providerType: "gitlab", providerId: "gl-1", q: "web" }
→ dokploy_application { action: "setSource", applicationId: "app-123", sourceType: "gitlab",
    owner: "team", repository: "web", branch: "main", providerId: "gl-1",
    gitlabProjectId: 42, gitlabPathNamespace: "team/web" }
→ dokploy_application { action: "deploy", applicationId: "app-123" }
```

### Deploy a ready-made service

```
"Set up Plausible analytics"
→ dokploy_compose { action: "templates", q: "plausible" }
→ dokploy_compose { action: "deployTemplate", templateId: "plausible", environmentId: "env-1" }   # composeId
→ dokploy_compose { action: "deploy", composeId: "cmp-9" }
```

### Roll back a bad deploy

```
"Roll the web app back to the last good deploy"
→ dokploy_deployment { action: "list", applicationId: "app-123" }                  # Rollback ID
→ dokploy_deployment { action: "rollback", rollbackId: "rb-7" }
```

Rollbacks exist only for deploys made after `dokploy_application` `update` set `rollbackActive: true` and a `rollbackRegistryId`.

### Read a database's logs

```
"Why is postgres restarting?" → dokploy_database { action: "readLogs", dbType: "postgres", databaseId: "db-456", since: "1h" }
```

## Development

This server is `servers/dokploy` in the [sapientsai/mcp-servers](https://github.com/sapientsai/mcp-servers) monorepo. Install from the repo root, then work in this folder:

```bash
pnpm install      # at the repo root
pnpm dev          # Development mode with watch
pnpm validate     # Format + lint + test + build
pnpm run ci       # validate's checks without fixing, as CI runs them (type `run`: `pnpm ci` is a clean install)
pnpm inspect      # Open MCP Inspector
```

## License

MIT

---

**A <a href="https://sapientsai.com/"><img src="https://sapientsai.com/images/logo.svg" alt="SapientsAI logo" width="18" align="absmiddle"></a> <a href="https://sapientsai.com/">SapientsAI</a> project** · Maintained by [Jordan Burke](https://github.com/jordanburke)
