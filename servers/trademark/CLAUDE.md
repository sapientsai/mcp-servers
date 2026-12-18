# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Trademark MCP Server: tools that read USPTO trademark records from the TSDR API (status, images and documents, by serial or registration number). It runs on somamcp (`createServer` from `somamcp/node`) and builds with ts-builds and tsdown, as the other servers here do. `src/index.ts` registers the tools, `src/bin.ts` starts stdio, and `src/server.ts` starts HTTP (`/mcp` and `/health` on `PORT`, default 3000).

This server lives in `servers/trademark` of the `sapientsai/mcp-servers` monorepo; the root CLAUDE.md has the repo-wide rules. It moved here from `jordanburke/trademark-mcp-server` with its history. Install from the repo root. Release from the root too: `pnpm release trademark <patch|minor|major>` tags `trademark-mcp-server@<version>`, and `git push --follow-tags` publishes this package alone. It has an `mcpName` but no `server.json`, so `publish.yml` skips the MCP Registry for it.

## Commands

```bash
pnpm run ci          # format, lint, typecheck, test and build checks, as CI runs them
pnpm test            # Vitest
pnpm build           # tsdown to dist/
pnpm serve:dev       # the HTTP server with file watching (needs USPTO_API_KEY)
pnpm inspect         # build, then open the MCP Inspector
```

## Things to know

- **The TSDR API needs a key** (`USPTO_API_KEY`), from https://account.uspto.gov/api-manager/. The API answers 401 without one, so each tool checks for the key first and answers that it isn't configured, sending nothing.
- **No Docker setup here.** Its old Dockerfile, compose files, nginx config and Smithery config didn't move: the root CLAUDE.md asks for a Dockerfile built from the repo root, only for a server something self-hosts. They remain in the history.
