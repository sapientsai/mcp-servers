# temporal-mcp-server

[![npm version](https://img.shields.io/npm/v/temporal-mcp-server.svg)](https://www.npmjs.com/package/temporal-mcp-server)

MCP server for time, timezone, and duration tools.

Run it **locally over stdio** (Claude Desktop, Claude Code, any local MCP client), **locally over HTTP**, or use the **hosted instance** — same tools, same code, three ways to run it.

A public instance runs on Cloudflare Workers at **`https://time.somamcp.com/mcp`**:

```bash
claude mcp add --transport http temporal https://time.somamcp.com/mcp
```

Built on **somamcp** ([README](https://github.com/sapientsai/SomaMCP#readme) · [npm](https://www.npmjs.com/package/somamcp)), which supplies the MCP plumbing, telemetry, and health/introspection endpoints for both runtimes. Time logic is pure and functional, using [functype](https://github.com/jordanburke/functype).

## Tools

| Tool                    | Purpose                                                                                             |
| ----------------------- | --------------------------------------------------------------------------------------------------- |
| `get_current_time`      | Current time as epoch, UTC ISO-8601, and wall-clock in any IANA timezone                            |
| `convert_timezone`      | Render an ISO-8601 timestamp in a target timezone                                                   |
| `add_duration`          | Add or subtract an ISO-8601 duration, with calendar-aware month arithmetic                          |
| `time_between`          | Elapsed time between two timestamps, in whole units plus a readable summary                         |
| `date_info`             | A date's weekday, ISO week and week-year, day of year, quarter; a zone's DST state and next change  |
| `find_meeting_times`    | Times inside every participant's working hours, each on their own zone's wall clock                 |
| `add_business_days`     | Move a number of business days from a date, skipping non-working weekdays and the holidays you pass |
| `business_days_between` | Business days between two dates: the count `add_business_days` would need                           |
| `find_timezone`         | IANA zones from an id, a city in an id, an alias, or a zone name or abbreviation                    |

`somamcp` also registers an `info` tool and `/health`, `/health/detail`, `/info`, and `/dashboard` endpoints.

### Behaviour worth knowing

**Date units are calendar units; time units are exact.** This is the distinction that makes DST come out right, and it follows ISO-8601 and [Temporal](https://tc39.es/proposal-temporal/docs/duration.html):

| Across US "fall back"              | Result                                                        |
| ---------------------------------- | ------------------------------------------------------------- |
| `2026-11-01T00:00-04:00` + `P1D`   | `2026-11-02T00:00` — same wall clock next day (25 real hours) |
| `2026-11-01T00:00-04:00` + `PT24H` | `2026-11-01T23:00` — exactly 24 hours                         |

Both are correct, and they differ. "Tomorrow" is a calendar idea; "24 hours from now" is a physical one.

**`timezone` governs the arithmetic, not just the rendering.** Calendar units are applied to that zone's wall clock, so `add_duration` in `America/New_York` behaves the way a person in New York expects.

**Month arithmetic clamps rather than overflows.** `P1M` on `2026-01-31` returns `2026-02-28`, not `2026-03-03`.

**Offsets are resolved per instant, not per zone.** `America/New_York` reports `-04:00` in August and `-05:00` in January. DST comes from the runtime's tz database, so there is no offset table here to go stale.

**Naive timestamps are read in the supplied timezone.** `2026-11-01T00:00:00` with `America/New_York` means midnight in New York. It never falls back to the host's zone — that would answer differently on a laptop than on a Worker.

**Timestamp parsing is strict.** Only ISO-8601 forms are accepted; `17 Aug 2026` is rejected with a hint. `new Date()` would have taken it and resolved it against whatever zone the process happened to run in.

**Elapsed components share one sign.** `time_between` returns all of `days`/`hours`/`minutes`/`seconds` negative for a backward interval, so summing them is correct, plus a `direction` of `past`/`future`/`same`.

**Holidays aren't built in.** `add_business_days` and `business_days_between` skip only the holidays you pass, because public holidays differ by country, region and employer and change every year. Workdays default to Monday to Friday and can be set, for a Sunday-to-Thursday week for example. The start date never counts: one business day after a Friday is the Monday, and Monday to Friday of one week is 4.

**Calendar dates are taken as written.** A `YYYY-MM-DD` date isn't shifted through UTC, so `2026-08-17` is the 17th in every zone. A timestamp gives the date its instant shows in the zone you name. `date_info` reads a zone's daylight-saving state at local noon on a calendar date, since a few zones skip midnight when it starts.

**Daylight saving comes from the runtime too.** A zone's standard offset is the smaller of its 1 January and 1 July offsets, which holds in both hemispheres. The next offset change is found by sampling each day for 400 days and narrowing to the second. Intl has no transition API.

**Meeting hours are read on each zone's own clock.** In a week when New York has changed for daylight saving and London hasn't, the overlap really is an hour longer, and `find_meeting_times` says so. Days are counted on the first participant's calendar, and no overlap is an empty list, not an error.

**Zone lookup has no city list.** `find_timezone` matches zone ids, the city in an id ("tokyo", "new york"), aliases the runtime accepts ("Kolkata"), and the names and abbreviations ICU knows ("Eastern Time", "IST", "CET", "AEST"). A city that isn't in an id, such as Boston, finds nothing, and the reply says to use the nearest large city. Abbreviations are ambiguous, so every match ICU knows is returned. ICU doesn't know them all: "IST" finds India and Sri Lanka, not Ireland or Israel. ICU's old three-letter ids aren't taken as zones: it reads "BST" as Bangladesh.

**Errors carry a hint.** An unknown timezone returns the bad value _and_ the expected format, so a calling agent can correct itself instead of guessing again.

## Running as a local MCP server

Needs Node.js 24 or later. It is also listed in the [MCP Registry](https://registry.modelcontextprotocol.io) as `io.github.sapientsai/temporal-mcp-server`.

Stdio is the default and the mode local clients expect. Nothing is hosted, nothing listens on a port — your client launches the process and talks to it over stdin/stdout.

### Claude Code

```bash
claude mcp add temporal -- npx -y temporal-mcp-server
```

### Claude Desktop

Add to `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "temporal": {
      "command": "npx",
      "args": ["-y", "temporal-mcp-server"]
    }
  }
}
```

On macOS that file lives at `~/Library/Application Support/Claude/claude_desktop_config.json`; on Windows, `%APPDATA%\Claude\claude_desktop_config.json`. Restart Claude Desktop after editing it.

### Running from a clone

If you'd rather not go through npm, clone [sapientsai/mcp-servers](https://github.com/sapientsai/mcp-servers), where this server is `servers/temporal`:

```bash
pnpm install        # at the repo root
cd servers/temporal
pnpm build
pnpm start          # stdio
```

Then point your client at the built entry point:

```bash
claude mcp add temporal -- node /absolute/path/to/temporal-mcp-server/dist/node.js
```

```json
{
  "mcpServers": {
    "temporal": {
      "command": "node",
      "args": ["/absolute/path/to/temporal-mcp-server/dist/node.js"]
    }
  }
}
```

The package also installs a `temporal-mcp-server` binary, so a global install (`npm i -g temporal-mcp-server`) lets you use that name directly as the command.

### Working in this repo

A checked-in `.mcp.json` registers the local build as the `temporal` server, so Claude Code picks up **your** changes rather than the hosted instance:

```json
{
  "mcpServers": {
    "temporal": {
      "command": "node",
      "args": ["dist/node.js"]
    }
  }
}
```

Run `pnpm build` first — it points at `dist/`, so an unbuilt checkout has nothing to launch.

### Verifying it works

The server speaks JSON-RPC on stdout, so you can drive it by hand:

```bash
printf '%s\n%s\n%s\n' \
  '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"smoke","version":"1.0.0"}}}' \
  '{"jsonrpc":"2.0","method":"notifications/initialized"}' \
  '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"get_current_time","arguments":{"timezone":"Asia/Tokyo"}}}' \
  | node dist/node.js
```

Only JSON-RPC goes to stdout; logs go to stderr, so piping is safe.

## Running locally over HTTP

For clients that speak streamable HTTP rather than stdio:

```bash
pnpm start:http     # http://localhost:3333/mcp — override the port with PORT
```

This is the same server and the same tools; only the transport differs.

## Running remotely on Cloudflare Workers

```bash
pnpm cf:dev         # local workerd runtime
pnpm cf:deploy      # build + edge-safety check + deploy
```

`cf:deploy` runs `pnpm build` first, which includes `check:worker` — so a bundle carrying a Node built-in fails before anything reaches Cloudflare.

### The public instance

The public instance at `time.somamcp.com` is no longer deployed from this repo. It is hosted from a separate, private deploy repo, which installs this package from npm and deploys it through Cloudflare Workers Builds. A change here reaches it after an npm release and a version bump there.

`pnpm cf:deploy` still works for running your own copy. It deploys a Worker named `temporal-mcp-server`, the name in `wrangler.jsonc`, so on the account that hosts the public instance it would replace that instance. Change `name` first, or use `pnpm cf:dev`.

The MCP endpoint is at `/mcp`. To require a bearer token:

```bash
wrangler secret put MCP_AUTH_TOKEN
```

With `MCP_AUTH_TOKEN` set, unauthenticated calls to `/mcp` get a 401. Leave it unset and the endpoint is public — reasonable for a clock, not for much else.

### Build provenance

`scripts/deploy.mjs` stamps the deploy with `GIT_COMMIT`, `GIT_BRANCH`, and `BUILD_DATE`, so the `info` tool and `/info` report exactly what is running:

```bash
curl -s https://time.somamcp.com/info   # protected; also available via the `info` MCP tool
```

Workers Builds exposes `WORKERS_CI_COMMIT_SHA` and `WORKERS_CI_BRANCH` during the build, but **build variables are not readable at runtime** — they have to be forwarded as Worker vars, which is what the deploy script does. Running `pnpm cf:deploy` locally falls back to `git rev-parse`, and a deploy from a dirty tree is stamped `<sha>-dirty` rather than claiming to be a commit it isn't.

### Connecting a client to the deployed worker

The public instance is served from a custom domain:

```bash
claude mcp add --transport http temporal https://time.somamcp.com/mcp
```

With a token set, pass it as a header:

```bash
claude mcp add --transport http temporal https://time.somamcp.com/mcp \
  --header "Authorization: Bearer $MCP_AUTH_TOKEN"
```

Health check: [`https://time.somamcp.com/health`](https://time.somamcp.com/health).

`pnpm cf:dev` serves the same thing on `http://localhost:8787/mcp`, so you can point a client at a local workerd instance before deploying.

### Why the worker imports `somamcp`, and the Node entry `somamcp/node`

`somamcp`'s main entry uses web-standard APIs only. `somamcp/node` adds what only Node can do: the port listener, stdio, and file helpers. So `src/worker.ts` imports `somamcp`, `src/node.ts` imports `somamcp/node`, and `pnpm check:worker` fails the build if a `node:` import, a bare Node built-in, or `somamcp/node` reaches the worker bundle.

See [somamcp on Workers](https://github.com/sapientsai/SomaMCP#on-workers) for the full story.

The check walks the actual import graph from `dist/worker.js` rather than matching filenames — the bundler hoists code shared with the Node entry into a chunk with a generated name, and a filename glob would skip exactly the file most likely to carry a leak.

`nodejs_compat` is deliberately **not** enabled in `wrangler.jsonc`. If a Node built-in ever arrives, the build should fail loudly rather than be silently shimmed.

## Architecture

```
src/
  clock.ts    pure time logic — Either<TemporalError, T>, no I/O, no globals
  calendar.ts civil dates: parsing and date points in a timezone
  business.ts business-day arithmetic over workdays and holidays
  meetings.ts meeting windows shared by several participants' working hours
  zones.ts    UTC offsets and DST transitions
  tools.ts    MCP tool registration; takes a server, creates none
  index.ts    library surface (runtime-agnostic)
  node.ts     entry: somamcp/node -> stdio + httpStream
  worker.ts   entry: somamcp      -> export default { fetch }
  version.ts  generated from package.json
```

`registerTemporalTools(server)` takes the server rather than building one, so both entry points register identical tools. Nothing in `clock.ts`, `calendar.ts`, `business.ts`, `meetings.ts`, `zones.ts`, `tools.ts`, or `index.ts` touches `process`, the filesystem, or any Node built-in.

Failures are values. Every fallible function in `clock.ts` returns `Either<TemporalError, T>`; the tool layer folds a `Left` into an MCP error result. Nothing depends on stack unwinding, which is what lets the same logic run unchanged on both runtimes.

## Development

Run these in `servers/temporal`, after `pnpm install` at the repo root.

```bash
pnpm validate       # format + lint + typecheck + test + build + version and worker checks
pnpm run ci         # validate's checks without fixing, as CI runs them (type `run`: `pnpm ci` is a clean install)
pnpm test           # the test suite
pnpm check:worker   # verify the worker bundle is edge-safe
```

`test/worker.spec.ts` drives real `Request` objects through the Worker's `fetch` handler over the MCP wire protocol, so integration breakage surfaces in CI rather than after a deploy.

## License

MIT

---

**A <a href="https://sapientsai.com/"><img src="https://sapientsai.com/images/logo.svg" alt="SapientsAI logo" width="18" align="absmiddle"></a> <a href="https://sapientsai.com/">SapientsAI</a> project** · Maintained by [Jordan Burke](https://github.com/jordanburke)
