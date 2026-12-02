#!/usr/bin/env node
// Fails when servers disagree on the range of a shared dependency. Every server should track our own
// libraries, the Node types and zod together, so a bump lands everywhere in one PR. A server that
// must stay behind on purpose goes in ALLOWED_DRIFT with the reason.
// Usage: node scripts/check-shared-deps.mjs
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"

const SHARED = ["functype", "functype-log", "functype-os", "somamcp", "ts-builds", "@types/node", "zod"]

// "<server>:<dependency>" -> why it differs, e.g. new Map([["patents:zod", "pinned until X is fixed"]]).
// A server that doesn't declare a dependency at all is skipped, so none is needed today.
const ALLOWED_DRIFT = new Map()

const servers = readdirSync("servers", { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => ({ name: d.name, pkg: JSON.parse(readFileSync(join("servers", d.name, "package.json"), "utf8")) }))

const rangeOf = (pkg, dep) => pkg.dependencies?.[dep] ?? pkg.devDependencies?.[dep] ?? pkg.peerDependencies?.[dep]

const problems = SHARED.flatMap((dep) => {
  const byRange = new Map()
  for (const { name, pkg } of servers) {
    const range = rangeOf(pkg, dep)
    if (range === undefined || ALLOWED_DRIFT.has(`${name}:${dep}`)) continue
    byRange.set(range, [...(byRange.get(range) ?? []), name])
  }
  if (byRange.size <= 1) return []
  const detail = [...byRange].map(([range, names]) => `  ${range}: ${names.join(", ")}`).join("\n")
  return [`${dep} has ${byRange.size} different ranges:\n${detail}`]
})

if (problems.length > 0) {
  console.error(`Shared dependencies drifted apart. Give every server the same range:\n\n${problems.join("\n\n")}`)
  process.exit(1)
}
console.log(`Shared dependencies agree across ${servers.length} servers: ${SHARED.join(", ")}`)
