import { mkdirSync, readFileSync } from "node:fs"
import { dirname } from "node:path"

import {
  checkOpenSsh,
  type Custody,
  nodeProcessRunner,
  type ProcessRunner,
  socketPathFor,
  startCaCustody,
} from "@ssh-mcp/core"
import { Either, Left, Map, Option, Right, Try } from "functype"
import { Path } from "functype-os"

import { checkRuntimeDir } from "./check.js"
import { type CaEntry, type Fleet } from "./fleet.js"
import { caKeySource, type CaWiring, defaultKnownHosts, defaultRuntimeDir, selfTestCas } from "./runners.js"
import { ensureCaKeyFiles } from "./setup.js"

export type CaStart = Readonly<{ wiring: Option<CaWiring>; created: ReadonlyArray<string> }>

// The side effects startCa needs, so tests can run it without OpenSSH or an agent.
export type CaStartDeps = Readonly<{
  proc: ProcessRunner
  checkOpenSsh: () => Promise<Either<string, void>>
  ensureKeyFiles: (cas: ReadonlyArray<CaEntry>) => Promise<Either<string, ReadonlyArray<string>>>
  makeDir: (dir: string) => void
  startCustody: (runtimeDir: string, cas: ReadonlyArray<CaEntry>) => Promise<Either<string, Custody>>
  selfTest: (custody: Custody, cas: ReadonlyArray<CaEntry>) => Promise<Either<string, void>>
  log: (line: string) => void
}>

export const nodeCaStartDeps: CaStartDeps = {
  proc: nodeProcessRunner,
  checkOpenSsh: () => checkOpenSsh(nodeProcessRunner),
  ensureKeyFiles: (cas) => ensureCaKeyFiles(cas, nodeProcessRunner),
  makeDir: (dir) => mkdirSync(dir, { recursive: true, mode: 0o700 }),
  startCustody: (runtimeDir, cas) =>
    startCaCustody(
      runtimeDir,
      cas.map((c) => caKeySource(c)),
      nodeProcessRunner,
    ),
  selfTest: (custody, cas) => selfTestCas(custody, cas, nodeProcessRunner),
  log: (line) => console.error(line),
}

const expanded = (path: string): Either<string, string> =>
  Path.expand(path).fold(
    (e) => Left<string, string>(`invalid path ${path}: ${e.message}`),
    (p) => Right<string, string>(p),
  )

const NO_CA: CaStart = { wiring: Option.none<CaWiring>(), created: [] }

type CaPaths = Readonly<{ runtimeDir: string; knownHosts: string }>

// The paths, checked in order: the runtime dir, known_hosts, then the control-socket length. Socket
// paths are fixed-length below runtimeDir, so one check covers every (agent, host).
const caPaths = (fleet: Fleet, mode: "serve" | "check"): Either<string, CaPaths> =>
  fleet.runtimeDir
    .fold(() => Right<string, string>(defaultRuntimeDir()), expanded)
    .map((configured) => (mode === "check" ? checkRuntimeDir(configured) : configured))
    .flatMap((runtimeDir) =>
      fleet.knownHosts
        .fold(() => Right<string, string>(defaultKnownHosts()), expanded)
        .flatMap((knownHosts) =>
          socketPathFor(runtimeDir, "unknown", "host").map((): CaPaths => ({ runtimeDir, knownHosts })),
        ),
    )

const makeKnownHostsDir = (knownHosts: string, deps: CaStartDeps): Either<string, void> =>
  Try(() => deps.makeDir(dirname(knownHosts))).fold(
    (e) => Left<string, void>(`cannot create ${dirname(knownHosts)}: ${e.message}`),
    () => Right<string, void>(undefined),
  )

// Loads every CA key into a private ssh-agent, then mints and discards one certificate per CA: a CA
// that can't sign stops startup now, not every call. A failed self-test shuts custody down.
const custodyFor = async (fleet: Fleet, paths: CaPaths, deps: CaStartDeps): Promise<Either<string, CaWiring>> =>
  (await deps.startCustody(paths.runtimeDir, fleet.cas)).flatMapAsync(async (custody) =>
    (await deps.selfTest(custody, fleet.cas)).foldAsync(
      async (err) => {
        await custody.shutdown()
        return Left<string, CaWiring>(err)
      },
      () => Right<string, CaWiring>({ custody, proc: deps.proc, knownHosts: paths.knownHosts }),
    ),
  )

// When any [[cas]] entry exists (with or without hosts using it yet): check OpenSSH and the paths,
// create any missing key_file, prepare known_hosts, and load every CA key into a private ssh-agent.
// The checks that need no runtime dir come first, so a bad path or a missing OpenSSH creates no key.
// Custody's own checks (the runtime dir's contents, hub.lock) run after key creation; a key made
// before one of those fails is reused on the next start. `check` creates nothing and uses its own
// runtime dir. A Left means startup must stop; no agent is left
// running behind it.
export const startCa = async (
  fleet: Fleet,
  mode: "serve" | "check",
  deps: CaStartDeps = nodeCaStartDeps,
): Promise<Either<string, CaStart>> => {
  if (fleet.cas.length === 0) return Right<string, CaStart>(NO_CA)
  return (await deps.checkOpenSsh())
    .flatMap(() => caPaths(fleet, mode))
    .flatMapAsync(async (paths) => {
      const made = mode === "serve" ? await deps.ensureKeyFiles(fleet.cas) : Right<string, ReadonlyArray<string>>([])
      return made.flatMapAsync(async (created) => {
        fleet.cas
          .filter((c) => created.includes(c.name))
          .forEach((c) =>
            deps.log(
              `created CA "${c.name}" key at ${c.key.kind === "file" ? c.key.path : ""}; add its line to each host (see fleet_setup)`,
            ),
          )
        const wiring = await makeKnownHostsDir(paths.knownHosts, deps).flatMapAsync(() =>
          custodyFor(fleet, paths, deps),
        )
        return wiring.map((w): CaStart => ({ wiring: Option<CaWiring>(w), created }))
      })
    })
}

// The public key of every CA in custody, for its enroll line. Custody writes each `.pub` itself
// while loading the key, so one it can't read means something is wrong now: a Left stops startup
// rather than leaving a CA with no line to add.
export const caPublicKeys = (
  cas: ReadonlyArray<CaEntry>,
  ca: Option<CaWiring>,
  read: (path: string) => string = (path) => readFileSync(path, "utf8"),
): Either<string, Map<string, string>> =>
  ca.fold(
    () => Right<string, Map<string, string>>(Map.of<string, string>()),
    (wiring) =>
      Either.traverse(cas, (c) =>
        wiring.custody.pubPath(c.name).fold(
          () => Left<string, readonly [string, string]>(`CA "${c.name}": custody has no public key for it`),
          (path) =>
            Try(() => read(path)).fold(
              (e) => Left<string, readonly [string, string]>(`CA "${c.name}": cannot read ${path}: ${e.message}`),
              (pub) => Right<string, readonly [string, string]>([c.name, pub.trim()]),
            ),
        ),
      ).map((pairs) => Map.of(...pairs.map(([k, v]): [string, string] => [k, v]))),
  )
