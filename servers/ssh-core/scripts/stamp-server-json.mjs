#!/usr/bin/env node
// Stamps the MCP Registry manifest (server.json) with package.json's version, in the current
// folder. server.json carries the version twice: at the top and in each packages[] entry.
// ssh-client and ssh-fleet run it as their `version` script, so `pnpm release <server> <level>`
// (which runs `npm version` in the server's folder) bumps both files in one commit.
import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

const dir = process.cwd()
const { version } = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"))

const serverPath = join(dir, "server.json")
const server = JSON.parse(readFileSync(serverPath, "utf8"))

server.version = version
for (const pkg of server.packages ?? []) pkg.version = version

writeFileSync(serverPath, JSON.stringify(server, null, 2) + "\n")
console.log(`stamped server.json with ${version}`)
