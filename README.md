# mcp-servers

[![mcp-servers MCP server](https://glama.ai/mcp/servers/sapientsai/mcp-servers/badges/score.svg)](https://glama.ai/mcp/servers/sapientsai/mcp-servers)

Small [MCP](https://modelcontextprotocol.io) servers built on [somamcp](https://github.com/sapientsai/SomaMCP), one npm package per server.

| Server                             | npm                                                                            | What it does                                                                                                |
| ---------------------------------- | ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| [dokploy](./servers/dokploy)       | [`dokploy-mcp-server`](https://www.npmjs.com/package/dokploy-mcp-server)       | Run a [Dokploy](https://dokploy.com) instance: apps, compose, databases, domains, git sources and servers   |
| [temporal](./servers/temporal)     | [`temporal-mcp-server`](https://www.npmjs.com/package/temporal-mcp-server)     | Time and timezone tools; hosted at `time.somamcp.com`                                                       |
| [openfda](./servers/openfda)       | [`openfda-mcp-server`](https://www.npmjs.com/package/openfda-mcp-server)       | FDA data (drugs, devices, recalls, adverse events) from openFDA; hosted at `openfda.somamcp.com`            |
| [patents](./servers/patents)       | [`patents-mcp-server`](https://www.npmjs.com/package/patents-mcp-server)       | Patent data from USPTO Open Data, PTAB, EPO OPS and BigQuery                                                |
| [rescuetime](./servers/rescuetime) | [`rescuetime-mcp-server`](https://www.npmjs.com/package/rescuetime-mcp-server) | Read your [RescueTime](https://www.rescuetime.com) productivity data                                        |
| [beszel](./servers/beszel)         | [`beszel-mcp-server`](https://www.npmjs.com/package/beszel-mcp-server)         | Read a [Beszel](https://beszel.dev) hub: systems, metrics, containers, disks, alerts; optional system edits |
| [quota](./servers/quota)           | [`quota-mcp-server`](https://www.npmjs.com/package/quota-mcp-server)           | A shared API-quota broker for agent fleets: one ledger per account, owner-set rate and concurrency limits   |
| [oura](./servers/oura)             | [`oura-ring-mcp-server`](https://www.npmjs.com/package/oura-ring-mcp-server)   | Read your [Oura Ring](https://ouraring.com) data: sleep, readiness, activity, heart rate and more           |
| [trademark](./servers/trademark)   | [`trademark-mcp-server`](https://www.npmjs.com/package/trademark-mcp-server)   | USPTO trademark records from the TSDR API: status, images and documents                                     |
| [dakboard](./servers/dakboard)     | [`dakboard-mcp-server`](https://www.npmjs.com/package/dakboard-mcp-server)     | Manage [DAKboard](https://dakboard.com) dashboards: screens, blocks, devices, loops and metrics             |
| [ssh-client](./servers/ssh-client) | [`ssh-client-mcp-server`](https://www.npmjs.com/package/ssh-client-mcp-server) | Run shell commands and tmux sessions on one remote host over SSH                                            |
| [ssh-fleet](./servers/ssh-fleet)   | [`ssh-fleet-mcp-server`](https://www.npmjs.com/package/ssh-fleet-mcp-server)   | Run commands across a fleet of SSH hosts from a TOML config, with audit log and policy                      |

Every server needs Node.js 24 or later. Each server's README covers installing and configuring it.

Every server except quota is also listed in the [MCP Registry](https://registry.modelcontextprotocol.io) as `io.github.sapientsai/<npm package>`, for example `io.github.sapientsai/dokploy-mcp-server`. quota has no MCP server command to list: its npm package holds the `quota-hook` helper, a Worker for a deploy repo to import, and the broker's library code, and the server runs on Cloudflare Workers.

## Development

```bash
pnpm install       # once, at the repo root
pnpm run ci        # every server's checks, as CI runs them
pnpm validate      # the same, fixing what it can
```

Work on one server from its folder, for example `cd servers/dokploy && pnpm test`.

The root `ci` also checks that every server uses the same range of the shared dependencies (`scripts/check-shared-deps.mjs`) and that every `bin` path is a plain relative path (`scripts/check-bins.mjs`).

## Releases

Each server is versioned and released on its own. A release is a tag `<package>@<version>`, which `pnpm release` makes on a clean, up-to-date `main`:

```bash
pnpm release dokploy patch   # bump, commit, tag dokploy-mcp-server@<version>
git push --follow-tags       # the tag publishes that server alone
```

The tag starts `.github/workflows/publish.yml`. It publishes the package to npm through trusted publishing, creates the GitHub release, and, when the server has a `server.json`, lists the new version in the MCP Registry. Each npm package's trusted publisher must name this repo and `publish.yml`.

## License

MIT

---

**A <a href="https://sapientsai.com/"><img src="https://sapientsai.com/images/logo.svg" alt="SapientsAI logo" width="18" align="absmiddle"></a> <a href="https://sapientsai.com/">SapientsAI</a> project** · Maintained by [Jordan Burke](https://github.com/jordanburke)
