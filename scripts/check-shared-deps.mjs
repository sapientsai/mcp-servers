#!/usr/bin/env node
// Fails when servers disagree on the range of a shared dependency. Every server should track our own
// libraries, the Node types and zod together, so a bump lands everywhere in one PR. A server that
// must stay behind on purpose goes in ALLOWED_DRIFT with the reason.
// Usage: node scripts/check-shared-deps.mjs
import { readdirSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")

// Exact names, or a prefix ending in "*" (functype* covers every functype-* package, present or future).
const SHARED = ["functype*", "somamcp", "ts-builds", "@types/node", "zod"]

// "<server>:<dependency>" -> why it differs, e.g. new Map([["patents:zod", "pinned until X is fixed"]]).
// A server that doesn't declare a dependency at all is skipped, so none is needed today.
const ALLOWED_DRIFT = new Map()

const SECTIONS = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]
const readPkg = (dir) => JSON.parse(readFileSync(join(root, dir, "package.json"), "utf8"))

// The root package.json counts too: it declares ts-builds for the workspace's own scripts.
const packages = [
  { name: "(root)", pkg: readPkg(".") },
  ...readdirSync(join(root, "servers"), { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => ({ name: d.name, pkg: readPkg(join("servers", d.name)) })),
]

const matches = (dep) => SHARED.some((p) => (p.endsWith("*") ? dep.startsWith(p.slice(0, -1)) : dep === p))

// Every (package, dependency, range) for a shared name, from every section, so one name declared twice
// at different ranges in one package.json is caught too.
const entries = packages.flatMap(({ name, pkg }) =>
  SECTIONS.flatMap((section) =>
    Object.entries(pkg[section] ?? {})
      .filter(([dep]) => matches(dep) && !ALLOWED_DRIFT.has(`${name}:${dep}`))
      .map(([dep, range]) => ({ name, dep, range })),
  ),
)

const byDep = Map.groupBy(entries, (e) => e.dep)
const problems = [...byDep].flatMap(([dep, list]) => {
  const byRange = Map.groupBy(list, (e) => e.range)
  if (byRange.size <= 1) return []
  const detail = [...byRange]
    .map(([range, es]) => `  ${range}: ${[...new Set(es.map((e) => e.name))].join(", ")}`)
    .join("\n")
  return [`${dep} has ${byRange.size} different ranges:\n${detail}`]
})

if (problems.length > 0) {
  console.error(`Shared dependencies drifted apart. Give every package the same range:\n\n${problems.join("\n\n")}`)
  process.exit(1)
}
console.log(
  `Shared dependencies agree across ${packages.length} package.json files: ${[...byDep.keys()].sort().join(", ")}`,
)
