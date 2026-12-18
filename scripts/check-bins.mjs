#!/usr/bin/env node
// Fails when a server's "bin" path starts with "./" or "/", or climbs out with "..". npm 11.19's
// publish calls "./dist/index.js" invalid and drops the entry from the published package, with only
// a warning, so `npx <server>` stops working while the publish run stays green.
// Usage: node scripts/check-bins.mjs
import { readdirSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")

const servers = readdirSync(join(root, "servers"), { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => ({ name: d.name, pkg: JSON.parse(readFileSync(join(root, "servers", d.name, "package.json"), "utf8")) }))

// A string "bin" is one command named after the package.
const binsOf = (pkg) => (typeof pkg.bin === "string" ? { [pkg.name]: pkg.bin } : (pkg.bin ?? {}))

const bad = (path) => path.startsWith("./") || path.startsWith("/") || path.split("/").includes("..")

const problems = servers.flatMap(({ name, pkg }) =>
  Object.entries(binsOf(pkg))
    .filter(([, path]) => bad(path))
    .map(
      ([cmd, path]) => `${name}: bin "${cmd}" is "${path}"; write it as a plain relative path, e.g. "dist/index.js"`,
    ),
)

if (problems.length > 0) {
  console.error(`check-bins: ${problems.length} bin path(s) npm would drop on publish:\n${problems.join("\n")}`)
  process.exit(1)
}
console.log(`check-bins: ${servers.length} servers, every bin path is publishable`)
