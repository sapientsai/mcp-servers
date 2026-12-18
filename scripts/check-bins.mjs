#!/usr/bin/env node
// Fails when a server's "bin" path isn't a plain relative path: one that starts with "./" or "/",
// or climbs out with "..". npm's publish rewrites "./dist/index.js" to "dist/index.js" and warns
// that the path "was invalid and removed", which reads like a dropped command. A plain path keeps
// the publish log free of that false alarm.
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
    .filter(([, path]) => typeof path !== "string" || bad(path))
    .map(
      ([cmd, path]) => `${name}: bin "${cmd}" is "${path}"; write it as a plain relative path, e.g. "dist/index.js"`,
    ),
)

if (problems.length > 0) {
  console.error(`check-bins: ${problems.length} bin path(s) npm would rewrite on publish:\n${problems.join("\n")}`)
  process.exit(1)
}
console.log(`check-bins: ${servers.length} servers, every bin path is publishable`)
