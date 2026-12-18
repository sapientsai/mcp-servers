import type { Wire } from "functype"
import { IO, Match } from "functype"
import { z } from "zod"

import type { DokployClient } from "../client/dokploy-client"
import { getDokployClient } from "../client/dokploy-client"
import type { ApiError } from "../client/errors"
import { formatApiError, ValidationError } from "../client/errors"
import type { RequestBody } from "../generated"
import type { DatabaseType, DokployDatabase } from "../types"
import { DB_ID_FIELDS, DB_TYPES } from "../types"
import { formatDatabase, formatDatabaseList } from "../utils/formatters"
import type { LogDriver, ResourceLimits } from "./tool-utils"
import {
  capText,
  formatEnvMutation,
  listEnvKeys,
  LOG_DRIVER_SCHEMA,
  mergeEnv,
  pickDefined,
  resourceLimits,
  saveWhole,
  unwrapSearch,
  withSearchTotal,
} from "./tool-utils"
import type { ToolServer } from "./types"

const ACTIONS = [
  "create",
  "get",
  "update",
  "move",
  "start",
  "stop",
  "deploy",
  "rebuild",
  "remove",
  "reload",
  "changeStatus",
  "saveEnvironment",
  "setEnvVars",
  "getEnvKeys",
  "getEnvValuesUnsafe",
  "saveExternalPort",
  "search",
  "readLogs",
] as const

const SEARCH_QUERY_FIELDS = [
  "q",
  "name",
  "appName",
  "description",
  "projectId",
  "environmentId",
  "limit",
  "offset",
] as const

const SHARED_CREATE_FIELDS = [
  "name",
  "environmentId",
  "databasePassword",
  "dockerImage",
  "description",
  "serverId",
] as const

const LIBSQL_CREATE_FIELDS = [
  "name",
  "appName",
  "dockerImage",
  "environmentId",
  "description",
  "databaseUser",
  "databasePassword",
  "sqldNode",
  "sqldPrimaryUrl",
  "enableNamespaces",
  "serverId",
] as const

// Dokploy drops a field the engine doesn't have without an error, so each engine lists its own.
const CREATE_FIELDS = {
  postgres: [...SHARED_CREATE_FIELDS, "databaseName", "databaseUser"],
  mysql: [...SHARED_CREATE_FIELDS, "databaseName", "databaseUser", "databaseRootPassword"],
  mariadb: [...SHARED_CREATE_FIELDS, "databaseName", "databaseUser", "databaseRootPassword"],
  mongo: [...SHARED_CREATE_FIELDS, "databaseUser"],
  redis: SHARED_CREATE_FIELDS,
  libsql: LIBSQL_CREATE_FIELDS,
} as const satisfies Record<DatabaseType, ReadonlyArray<string>>

const UPDATE_FIELDS = ["name", "description", "dockerImage", "command", "logDriverSwarm"] as const

/** `null` closes the port. */
type PortSetting = Wire<number | null>

type DatabaseArgs = {
  action: (typeof ACTIONS)[number]
  dbType: DatabaseType
  databaseId?: string
  name?: string
  environmentId?: string
  databaseName?: string
  databaseUser?: string
  databasePassword?: string
  databaseRootPassword?: string
  dockerImage?: string
  description?: string
  serverId?: string
  command?: string
  memoryLimit?: number
  cpuLimit?: number
  shmSize?: ResourceLimits["shmSize"]
  logDriverSwarm?: LogDriver
  targetEnvironmentId?: string
  appName?: string
  applicationStatus?: "idle" | "running" | "done" | "error"
  env?: string
  set?: string
  unset?: ReadonlyArray<string>
  externalPort?: PortSetting
  externalGRPCPort?: PortSetting
  externalAdminPort?: PortSetting
  sqldNode?: "primary" | "replica"
  sqldPrimaryUrl?: string
  enableNamespaces?: boolean
  tail?: number
  since?: string
  search?: string
  q?: string
  projectId?: string
  limit?: number
  offset?: number
}

function dbBody(dbType: DatabaseType, databaseId: string): Record<string, unknown> {
  return { [DB_ID_FIELDS[dbType]]: databaseId }
}

export function buildDatabaseProgram(
  client: Pick<DokployClient, "get" | "post">,
  args: DatabaseArgs,
): IO<never, ApiError, string> {
  const { dbType } = args
  return Match(args.action)
    .case("create", () => {
      const body = {
        // Dokploy requires these four for libsql, so "not set" has to be said.
        ...(dbType === "libsql" && {
          enableNamespaces: args.enableNamespaces ?? false,
          description: null,
          sqldPrimaryUrl: null,
          serverId: null,
        }),
        ...pickDefined(args, CREATE_FIELDS[dbType]),
      }
      return client
        .post<DokployDatabase>(`${dbType}.create`, body)
        .map((db) => `# Database Created\n\n${formatDatabase(db, dbType)}`)
    })
    .case("get", () =>
      client
        .get<DokployDatabase>(`${dbType}.one`, dbBody(dbType, args.databaseId!) as Record<string, string>)
        .map((db) => `# Database Details\n\n${formatDatabase(db, dbType)}`),
    )
    .case("update", () => {
      // Dokploy drops an unknown field without an error, so say so here instead.
      if (dbType === "libsql" && args.shmSize !== undefined)
        return IO.fail<ApiError>(ValidationError("libsql has no shmSize setting"))
      const id = dbBody(dbType, args.databaseId!) as Record<string, string>
      const save = (kept: Record<string, unknown>) =>
        client
          .post<unknown>(`${dbType}.update`, {
            ...id,
            ...kept,
            ...pickDefined(args, UPDATE_FIELDS),
            ...resourceLimits(args),
          } as RequestBody<"postgres-update">)
          .map(() => `Database ${args.databaseId} (${dbType}) updated.`)
      // For libsql alone, Dokploy fills these two in when they are missing, which would swap the
      // database's image for the default one and turn namespaces off.
      return dbType === "libsql"
        ? saveWhole(client, args, { path: "libsql.one", params: id }, ["dockerImage", "enableNamespaces"], save)
        : save({})
    })
    .case("move", () =>
      client
        .post<unknown>(`${dbType}.move`, {
          ...dbBody(dbType, args.databaseId!),
          targetEnvironmentId: args.targetEnvironmentId!,
        })
        .map(() => `Database ${args.databaseId} moved to environment ${args.targetEnvironmentId}.`),
    )
    .case("start", () =>
      client
        .post<unknown>(`${dbType}.start`, dbBody(dbType, args.databaseId!))
        .map(() => `Database ${args.databaseId} (${dbType}): start completed.`),
    )
    .case("stop", () =>
      client
        .post<unknown>(`${dbType}.stop`, dbBody(dbType, args.databaseId!))
        .map(() => `Database ${args.databaseId} (${dbType}): stop completed.`),
    )
    .case("deploy", () =>
      client
        .post<unknown>(`${dbType}.deploy`, dbBody(dbType, args.databaseId!))
        .map(() => `Database ${args.databaseId} (${dbType}): deploy completed.`),
    )
    .case("rebuild", () =>
      client
        .post<unknown>(`${dbType}.rebuild`, dbBody(dbType, args.databaseId!))
        .map(() => `Database ${args.databaseId} (${dbType}): rebuild completed.`),
    )
    .case("remove", () =>
      client
        .post<unknown>(`${dbType}.remove`, dbBody(dbType, args.databaseId!))
        .map(() => `Database ${args.databaseId} (${dbType}): remove completed.`),
    )
    .case("reload", () =>
      client
        .post<unknown>(`${dbType}.reload`, {
          ...dbBody(dbType, args.databaseId!),
          appName: args.appName!,
        })
        .map(() => `Database ${args.databaseId} (${dbType}) reloaded.`),
    )
    .case("changeStatus", () =>
      client
        .post<unknown>(`${dbType}.changeStatus`, {
          ...dbBody(dbType, args.databaseId!),
          applicationStatus: args.applicationStatus!,
        })
        .map(() => `Database ${args.databaseId} status changed to ${args.applicationStatus}.`),
    )
    .case("saveEnvironment", () => {
      // Not withArgs: an empty string is how a caller clears the env.
      if (args.env === undefined)
        return IO.fail<ApiError>(ValidationError('saveEnvironment requires env ("" clears it)'))
      return client
        .post<unknown>(`${dbType}.saveEnvironment`, { ...dbBody(dbType, args.databaseId!), env: args.env })
        .map(() => `Environment saved for database ${args.databaseId}.`)
    })
    .case("setEnvVars", () =>
      client
        .get<DokployDatabase>(`${dbType}.one`, dbBody(dbType, args.databaseId!) as Record<string, string>)
        .flatMap((db) => {
          const merged = mergeEnv(db.env, args.set, args.unset)
          const body: Record<string, unknown> = { ...dbBody(dbType, args.databaseId!), env: merged.blob }
          return client
            .post<unknown>(`${dbType}.saveEnvironment`, body)
            .map(() => formatEnvMutation(`${dbType} database`, args.databaseId!, merged))
        }),
    )
    .case("getEnvKeys", () =>
      client
        .get<DokployDatabase>(`${dbType}.one`, dbBody(dbType, args.databaseId!) as Record<string, string>)
        .map((db) => {
          const keys = listEnvKeys(db.env)
          return keys.length
            ? `# Env Keys for ${dbType} database ${args.databaseId} (${keys.length})\n\n${keys.join("\n")}\n\n(Values hidden — use getEnvValuesUnsafe to reveal.)`
            : `No env vars set for ${dbType} database ${args.databaseId}.`
        }),
    )
    .case("getEnvValuesUnsafe", () =>
      client
        .get<DokployDatabase>(`${dbType}.one`, dbBody(dbType, args.databaseId!) as Record<string, string>)
        .map((db) => {
          const env = db.env ?? ""
          return env
            ? `# Env (UNSAFE — values revealed) for ${dbType} database ${args.databaseId}\n\n\`\`\`\n${env}\n\`\`\`\n\nThis output contains plaintext secret values. They are now in the tool transcript and any retained agent logs. Prefer getEnvKeys + setEnvVars for routine work.`
            : `No env vars set for ${dbType} database ${args.databaseId}.`
        }),
    )
    .case("saveExternalPort", () => {
      // libsql exposes three port endpoints via a single saveExternalPorts (plural) call.
      if (dbType === "libsql") {
        const body: Record<string, unknown> = dbBody(dbType, args.databaseId!)
        if (args.externalPort !== undefined) body.externalPort = args.externalPort
        if (args.externalGRPCPort !== undefined) body.externalGRPCPort = args.externalGRPCPort
        if (args.externalAdminPort !== undefined) body.externalAdminPort = args.externalAdminPort
        return client
          .post<unknown>("libsql.saveExternalPorts", body)
          .map(() => `External ports updated for libsql database ${args.databaseId}.`)
      }
      const { externalPort } = args
      if (externalPort === undefined)
        return IO.fail<ApiError>(ValidationError("saveExternalPort requires externalPort (null closes it)"))
      return client
        .post<unknown>(`${dbType}.saveExternalPort`, { ...dbBody(dbType, args.databaseId!), externalPort })
        .map(() =>
          externalPort === null
            ? `External port closed for database ${args.databaseId}.`
            : `External port set to ${externalPort} for database ${args.databaseId}.`,
        )
    })
    .case("search", () => {
      // The Dokploy API exposes `search` for postgres/mysql/mariadb/mongo/redis only —
      // there is no libsql.search endpoint.
      if (dbType === "libsql") {
        return IO.fail<ApiError>(
          ValidationError(
            "search is not supported for libsql; use dokploy_project or dokploy_environment to locate libsql databases",
          ),
        )
      }
      return client
        .get<unknown>(
          `${dbType}.search`,
          pickDefined(args, SEARCH_QUERY_FIELDS) as Record<string, string | number | boolean | undefined>,
        )
        .map((payload) => {
          const { items, total } = unwrapSearch<DokployDatabase>(payload)
          return withSearchTotal(formatDatabaseList(items, dbType), items, total)
        })
    })
    .case("readLogs", () => {
      if (!args.databaseId) return IO.fail<ApiError>(ValidationError("readLogs requires databaseId"))
      const params: Record<string, string> = {
        [DB_ID_FIELDS[dbType]]: args.databaseId,
        ...(args.tail !== undefined && { tail: String(args.tail) }),
        ...(args.since !== undefined && { since: args.since }),
        ...(args.search !== undefined && { search: args.search }),
      }
      return client
        .get<string>(`${dbType}.readLogs`, params)
        .map((logs) => `# ${dbType} logs (${args.databaseId})\n\n\`\`\`\n${capText(logs || "(no log output)")}\n\`\`\``)
    })
    .exhaustive()
}

export function registerDatabaseTools(server: ToolServer) {
  server.addTool({
    name: "dokploy_database",
    description:
      "Manage databases (postgres/mysql/mariadb/mongo/redis/libsql). create: dbType+name+environmentId+databasePassword. Per-engine extras — postgres/mysql/mariadb: REQUIRE databaseName+databaseUser; mysql/mariadb also accept databaseRootPassword. mongo: REQUIRES databaseUser (databaseName not used). redis: only databasePassword (no databaseName/User). libsql: REQUIRES appName+dockerImage+sqldNode (primary|replica); accepts sqldPrimaryUrl+enableNamespaces. get: dbType+databaseId (returns metadata + masked env summary — never values). update: dbType+databaseId+fields. move: dbType+databaseId+targetEnvironmentId. start/stop/deploy/rebuild/remove: dbType+databaseId. reload: dbType+databaseId+appName. changeStatus: dbType+databaseId+applicationStatus (idle|running|done|error). saveEnvironment: dbType+databaseId+env (full replace). setEnvVars: dbType+databaseId + set?/unset? (merge inside the server, masked confirmation only). getEnvKeys: dbType+databaseId — KEY names only. getEnvValuesUnsafe: dbType+databaseId — UNSAFE escape hatch that returns full KEY=VALUE pairs. saveExternalPort: dbType+databaseId+externalPort, null to close it (libsql also accepts externalGRPCPort/externalAdminPort). search: dbType + q|name|appName|description|projectId|environmentId + limit/offset — searches within the given dbType (not supported for libsql). readLogs: dbType+databaseId, tail? (default 100), since? ('all' or a duration like '1h'), search? (substring filter). Note: the API's search index is narrower than the project tree — it can return fewer results than dokploy_project/dokploy_overview list, so use it to find a known service, not to inventory.",
    parameters: z.object({
      action: z.enum(ACTIONS),
      dbType: z.enum(DB_TYPES).describe("postgres, mysql, mariadb, mongo, redis, or libsql"),
      databaseId: z.string().optional(),
      name: z.string().optional(),
      environmentId: z.string().optional(),
      databaseName: z.string().optional(),
      databaseUser: z.string().optional(),
      databasePassword: z.string().optional(),
      databaseRootPassword: z.string().optional().describe("mysql/mariadb only"),
      dockerImage: z.string().optional(),
      description: z.string().optional(),
      serverId: z.string().optional(),
      command: z.string().optional(),
      memoryLimit: z.number().int().optional().describe("Bytes, e.g. 1073741824 for 1 GB"),
      cpuLimit: z.number().int().optional().describe("Nano-CPUs, e.g. 2000000000 for 2 CPUs"),
      shmSize: z
        .number()
        .int()
        .positive()
        .nullable()
        .optional()
        .describe("update: /dev/shm in bytes; null clears it. Not for libsql"),
      logDriverSwarm: LOG_DRIVER_SCHEMA.optional().describe(
        "update: Docker log driver, e.g. {Name:'json-file',Options:{'max-size':'10m'}}; null clears it",
      ),
      targetEnvironmentId: z.string().optional(),
      appName: z.string().optional(),
      applicationStatus: z.enum(["idle", "running", "done", "error"]).optional(),
      env: z
        .string()
        .optional()
        .describe("Environment variables as KEY=VALUE pairs, one per line. Used by saveEnvironment (full replace)."),
      set: z.string().optional().describe("setEnvVars: KEY=VALUE pairs to upsert, one per line."),
      unset: z.array(z.string()).optional().describe("setEnvVars: list of KEY names to remove."),
      externalPort: z.number().nullable().optional().describe("saveExternalPort: null closes it"),
      externalGRPCPort: z.number().nullable().optional().describe("libsql only"),
      externalAdminPort: z.number().nullable().optional().describe("libsql only"),
      sqldNode: z.enum(["primary", "replica"]).optional().describe("libsql sqld role"),
      sqldPrimaryUrl: z.string().optional().describe("libsql replica primary URL"),
      enableNamespaces: z.boolean().optional().describe("create/update: libsql multi-tenant namespaces"),
      tail: z.number().int().min(1).max(10000).optional().describe("readLogs: recent lines to return (default 100)"),
      since: z
        .string()
        .regex(/^(all|\d+[smhd])$/)
        .optional()
        .describe("readLogs: 'all' or a duration like '30m', '1h', '7d'"),
      search: z
        .string()
        .regex(/^[a-zA-Z0-9 ._-]{0,500}$/)
        .optional()
        .describe("readLogs: only lines containing this (letters, digits and ' ._-')"),
      q: z.string().optional().describe("search: freeform query"),
      projectId: z.string().optional().describe("search: filter to a project"),
      limit: z.number().int().min(1).max(100).optional().describe("search: max results (default 20)"),
      offset: z.number().int().min(0).optional().describe("search: pagination offset"),
    }),
    execute: async (args) => {
      const either = await buildDatabaseProgram(getDokployClient(), args).run()
      if (either.isRight()) return either.value
      // eslint-disable-next-line functype/prefer-either -- intentional boundary throw for SomaMCP error classification.
      throw new Error(formatApiError(either.value))
    },
  })
}
