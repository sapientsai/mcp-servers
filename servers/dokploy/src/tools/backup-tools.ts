import type { IO } from "functype"
import { Match } from "functype"
import { z } from "zod"

import type { DokployClient } from "../client/dokploy-client"
import { getDokployClient } from "../client/dokploy-client"
import type { ApiError } from "../client/errors"
import { formatApiError } from "../client/errors"
import type { RequestBody } from "../generated"
import type { DokployBackup } from "../types"
import { formatBackup } from "../utils/formatters"
import { jsonSection, pickDefined, saveWhole, withArgs } from "./tool-utils"
import type { ToolServer } from "./types"

const ACTIONS = [
  "create",
  "get",
  "update",
  "remove",
  "listFiles",
  "listFilesByBackup",
  "getDownloadUrl",
  "manualBackup",
] as const

// API enum for backup.create / backup.update databaseType.
const DATABASE_TYPES = ["postgres", "mariadb", "mysql", "mongo", "web-server", "libsql"] as const

// MCP-internal discriminator for manualBackup — routes to per-DB endpoints.
const MANUAL_BACKUP_TYPES = ["postgres", "mysql", "mariadb", "mongo", "compose", "libsql", "webServer"] as const

const CREATE_FIELDS = [
  "schedule",
  "prefix",
  "destinationId",
  "database",
  "databaseType",
  "enabled",
  "keepLatestCount",
  "includeEncryptionKey",
  "postgresId",
  "mysqlId",
  "mariadbId",
  "mongoId",
  "libsqlId",
  "composeId",
  "serviceName",
] as const

const UPDATE_FIELDS = [
  "schedule",
  "prefix",
  "destinationId",
  "database",
  "serviceName",
  "databaseType",
  "enabled",
  "keepLatestCount",
  "metadata",
] as const

type BackupArgs = {
  action: (typeof ACTIONS)[number]
  backupId?: string
  schedule?: string
  prefix?: string
  destinationId?: string
  database?: string
  databaseType?: (typeof DATABASE_TYPES)[number]
  serviceName?: string
  enabled?: boolean
  keepLatestCount?: number
  includeEncryptionKey?: boolean
  postgresId?: string
  mysqlId?: string
  mariadbId?: string
  mongoId?: string
  libsqlId?: string
  composeId?: string
  backupType?: (typeof MANUAL_BACKUP_TYPES)[number]
  search?: string
  serverId?: string
  fileName?: string
}

const MANUAL_BACKUP_ENDPOINTS: Record<NonNullable<BackupArgs["backupType"]>, string> = {
  postgres: "backup.manualBackupPostgres",
  mysql: "backup.manualBackupMySql",
  mariadb: "backup.manualBackupMariadb",
  mongo: "backup.manualBackupMongo",
  compose: "backup.manualBackupCompose",
  libsql: "backup.manualBackupLibsql",
  webServer: "backup.manualBackupWebServer",
}

export function buildBackupProgram(
  client: Pick<DokployClient, "get" | "post">,
  args: BackupArgs,
): IO<never, ApiError, string> {
  return Match(args.action)
    .case("create", () =>
      client
        .post<DokployBackup>("backup.create", pickDefined(args, CREATE_FIELDS))
        .map((backup) => `# Backup Created\n\n${formatBackup(backup)}`),
    )
    .case("get", () =>
      client
        .get<DokployBackup>("backup.one", { backupId: args.backupId! })
        .map((backup) => `# Backup Details\n\n${formatBackup(backup)}`),
    )
    .case("update", () =>
      withArgs(args, ["backupId"], () =>
        saveWhole(client, args, { path: "backup.one", params: { backupId: args.backupId! } }, UPDATE_FIELDS, (body) =>
          client
            .post<unknown>("backup.update", {
              backupId: args.backupId!,
              ...body,
              ...pickDefined(args, ["includeEncryptionKey"]),
            })
            .map(() => `Backup ${args.backupId} updated.`),
        ),
      ),
    )
    .case("remove", () =>
      client
        .post<unknown>("backup.remove", { backupId: args.backupId! } satisfies RequestBody<"backup-remove">)
        .map(() => `Backup ${args.backupId} removed.`),
    )
    .case("listFiles", () => {
      const params: Record<string, string> = { destinationId: args.destinationId! }
      if (args.search) params.search = args.search
      if (args.serverId) params.serverId = args.serverId
      return client
        .get<unknown>("backup.listBackupFiles", params)
        .map((files) => `# Backup Files\n\n\`\`\`json\n${JSON.stringify(files, null, 2)}\n\`\`\``)
    })
    .case("listFilesByBackup", () =>
      withArgs(args, ["backupId"], () =>
        client
          .get<unknown>("backup.listBackupFilesByBackupId", { backupId: args.backupId! })
          .map((files) => jsonSection("Backup Files", files, "No files for this backup yet.")),
      ),
    )
    .case("getDownloadUrl", () =>
      withArgs(args, ["backupId", "fileName"], () =>
        client
          .post<{ url: string }>("backup.getDownloadUrl", {
            backupId: args.backupId!,
            fileName: args.fileName!,
          } satisfies RequestBody<"backup-getDownloadUrl">)
          .map(({ url }) => `${url}\n\nAnyone with this link can download the backup for 15 minutes.`),
      ),
    )
    .case("manualBackup", () =>
      withArgs(args, ["backupId", "backupType"], () =>
        client
          .post<unknown>(MANUAL_BACKUP_ENDPOINTS[args.backupType!], { backupId: args.backupId! })
          .map(() => `Manual ${args.backupType} backup triggered for backup config ${args.backupId}.`),
      ),
    )
    .exhaustive()
}

export function registerBackupTools(server: ToolServer) {
  server.addTool({
    name: "dokploy_backup",
    description:
      "Manage backups. create: schedule+prefix+destinationId+database+databaseType. Provide ONE service id matching databaseType: postgres→postgresId, mysql→mysqlId, mariadb→mariadbId, mongo→mongoId, libsql→libsqlId, web-server→(no id). For backups of a db running inside a compose stack: pass composeId+serviceName (and set databaseType to the engine, e.g. postgres). Optional on create/update: includeEncryptionKey to store the database encryption key with the backup. get: backupId. update: backupId + only the fields to change. remove: backupId. listFiles: destinationId. listFilesByBackup: backupId — the files one backup config has written. getDownloadUrl: backupId+fileName (from listFilesByBackup) — a link that downloads the backup for 15 minutes without a login, so treat it as a secret. manualBackup: backupId+backupType (postgres|mysql|mariadb|mongo|libsql for db backups; compose for whole-stack; webServer for the dokploy server itself).",
    parameters: z.object({
      action: z.enum(ACTIONS),
      backupId: z.string().optional(),
      schedule: z.string().optional().describe("Cron expression"),
      prefix: z.string().optional(),
      destinationId: z.string().optional(),
      database: z.string().optional(),
      databaseType: z
        .enum(DATABASE_TYPES)
        .optional()
        .describe("postgres | mariadb | mysql | mongo | web-server | libsql"),
      serviceName: z.string().optional(),
      enabled: z.boolean().optional(),
      keepLatestCount: z.number().optional(),
      includeEncryptionKey: z.boolean().optional().describe("Store the database encryption key alongside the backup"),
      postgresId: z.string().optional(),
      mysqlId: z.string().optional(),
      mariadbId: z.string().optional(),
      mongoId: z.string().optional(),
      libsqlId: z.string().optional(),
      composeId: z.string().optional(),
      backupType: z
        .enum(MANUAL_BACKUP_TYPES)
        .optional()
        .describe("Manual-backup target: postgres | mysql | mariadb | mongo | compose | libsql | webServer"),
      search: z.string().optional(),
      serverId: z.string().optional(),
      fileName: z.string().optional(),
    }),
    execute: async (args) => {
      const either = await buildBackupProgram(getDokployClient(), args).run()
      if (either.isRight()) return either.value
      // eslint-disable-next-line functype/prefer-either -- intentional boundary throw for SomaMCP error classification.
      throw new Error(formatApiError(either.value))
    },
  })
}
