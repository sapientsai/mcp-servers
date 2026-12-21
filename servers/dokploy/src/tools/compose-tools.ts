import type { Wire } from "functype"
import { IO, Match } from "functype"
import { z } from "zod"

import type { DokployClient } from "../client/dokploy-client"
import { getDokployClient } from "../client/dokploy-client"
import type { ApiError } from "../client/errors"
import { formatApiError, ValidationError } from "../client/errors"
import type { RequestBody } from "../generated"
import type { DokployCompose } from "../types"
import { formatCompose, formatComposeList } from "../utils/formatters"
import type { GitSource, GitSourceArgs } from "./git-source"
import {
  describeSource,
  GIT_SOURCE_PARAMS,
  GIT_SOURCES,
  SOURCE_REQUIRED,
  sourceFields,
  withProviderId,
} from "./git-source"
import {
  capText,
  formatEnvMutation,
  listEnvKeys,
  mergeEnv,
  pickDefined,
  unwrapSearch,
  withArgs,
  withSearchTotal,
} from "./tool-utils"
import type { ToolServer } from "./types"

const ACTIONS = [
  "create",
  "get",
  "update",
  "delete",
  "deploy",
  "start",
  "stop",
  "move",
  "loadServices",
  "loadMounts",
  "getDefaultCommand",
  "cancelDeployment",
  "cleanQueues",
  "killBuild",
  "refreshToken",
  "saveEnvironment",
  "setEnvVars",
  "getEnvKeys",
  "getEnvValuesUnsafe",
  "readLogs",
  "search",
  "setSource",
  "disconnectSource",
  "clearDeployments",
  "templates",
  "deployTemplate",
  "convertedCompose",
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

const UPDATE_FIELDS = [
  "name",
  "description",
  "composeFile",
  "env",
  "command",
  "sourceType",
  "customGitUrl",
  "customGitBranch",
  "customGitSSHKeyId",
  "repository",
  "branch",
  "owner",
  "composePath",
  "autoDeploy",
  "appName",
  "createEnvFile",
  "serviceNetworks",
  "isolatedDeployment",
] as const

type ComposeArgs = GitSourceArgs & {
  action: (typeof ACTIONS)[number]
  composeId?: string
  name?: string
  environmentId?: string
  description?: string
  composeType?: string
  composeFile?: string
  serverId?: string
  env?: string
  set?: string
  unset?: ReadonlyArray<string>
  command?: string
  sourceType?: GitSource | "raw"
  customGitBranch?: string
  composePath?: string
  autoDeploy?: boolean
  appName?: string
  createEnvFile?: boolean
  isolatedDeployment?: boolean
  templateId?: string
  tag?: string
  serviceNetworks?: ReadonlyArray<{
    serviceName: string
    networkIds: ReadonlyArray<string>
    detachDokployNetwork: boolean
    attachDokployNetwork?: boolean
  }>
  deleteVolumes?: boolean
  redeploy?: boolean
  freshVolumes?: boolean
  title?: string
  deployDescription?: string
  targetEnvironmentId?: string
  type?: string
  serviceName?: string
  containerId?: string
  tail?: number
  since?: string
  search?: string
  q?: string
  projectId?: string
  limit?: number
  offset?: number
}

/**
 * The env a saveEnvironment writes. compose.saveEnvironment replaces env and
 * requires it, so when the caller did not pass one the stored env is read and
 * sent back. Sending null there cleared the service's whole environment.
 *
 * Fails when compose.one did not return env: null would clear a value this
 * server never saw.
 */
function envToSave(client: Pick<DokployClient, "get" | "post">, args: ComposeArgs): IO<never, ApiError, string | null> {
  if (args.env !== undefined) return IO.succeed(args.env)
  return client
    .get<DokployCompose>("compose.one", { composeId: args.composeId! })
    .flatMap((compose) =>
      compose.env === undefined
        ? IO.fail<ApiError>(
            ValidationError(
              `Dokploy did not return env for compose ${args.composeId}, so it cannot be kept. Pass env explicitly ("" for none).`,
            ),
          )
        : IO.succeed(compose.env),
    )
}

export function buildComposeProgram(
  client: Pick<DokployClient, "get" | "post">,
  args: ComposeArgs,
): IO<never, ApiError, string> {
  return Match(args.action)
    .case("create", () =>
      client
        .post<DokployCompose>("compose.create", {
          name: args.name!,
          environmentId: args.environmentId!,
          ...(args.description && { description: args.description }),
          ...(args.composeType && { composeType: args.composeType }),
          ...(args.composeFile && { composeFile: args.composeFile }),
          ...(args.serverId && { serverId: args.serverId }),
        })
        .map((compose) => `# Compose Created\n\n${formatCompose(compose)}`),
    )
    .case("get", () =>
      client
        .get<DokployCompose>("compose.one", { composeId: args.composeId! })
        .map((compose) => `# Compose Details\n\n${formatCompose(compose)}`),
    )
    .case("update", () => {
      const body = { composeId: args.composeId!, ...pickDefined(args, UPDATE_FIELDS) }
      return client
        .post<unknown>("compose.update", body as RequestBody<"compose-update">)
        .map(() => `Compose ${args.composeId} updated.`)
    })
    .case("delete", () =>
      client
        .post<unknown>("compose.delete", {
          composeId: args.composeId!,
          deleteVolumes: args.deleteVolumes ?? false,
        } satisfies RequestBody<"compose-delete">)
        .map(() => `Compose ${args.composeId} deleted.`),
    )
    .case("deploy", () => {
      const endpoint = args.redeploy ? "compose.redeploy" : "compose.deploy"
      const body: Record<string, unknown> = { composeId: args.composeId! }
      if (args.title) body.title = args.title
      if (args.deployDescription) body.description = args.deployDescription
      if (args.freshVolumes !== undefined) body.freshVolumes = args.freshVolumes
      const verb = args.redeploy ? "Redeployment" : "Deployment"
      return client
        .post<unknown>(endpoint, body)
        .map(
          () =>
            `${verb} triggered for compose ${args.composeId}.\n\nNote: First deployments on new services may fail on Dokploy. If this fails, try deploying again immediately.`,
        )
    })
    .case("start", () =>
      client
        .post<unknown>("compose.start", { composeId: args.composeId! })
        .map(() => `Compose ${args.composeId}: start completed.`),
    )
    .case("stop", () =>
      client
        .post<unknown>("compose.stop", { composeId: args.composeId! })
        .map(() => `Compose ${args.composeId}: stop completed.`),
    )
    .case("move", () =>
      client
        .post<unknown>("compose.move", {
          composeId: args.composeId!,
          targetEnvironmentId: args.targetEnvironmentId!,
        })
        .map(() => `Compose ${args.composeId} moved to environment ${args.targetEnvironmentId}.`),
    )
    .case("loadServices", () =>
      client
        .get<unknown>("compose.loadServices", {
          composeId: args.composeId!,
          ...(args.type && { type: args.type }),
        })
        .map((services) => `# Compose Services\n\n\`\`\`json\n${JSON.stringify(services, null, 2)}\n\`\`\``)
        .catchTag("HttpStatusError", (err) =>
          err.status === 404
            ? IO.succeed("No services loaded yet. Deploy the compose service first, then call loadServices.")
            : IO.fail(err),
        ),
    )
    .case("loadMounts", () =>
      client
        .get<unknown>("compose.loadMountsByService", {
          composeId: args.composeId!,
          serviceName: args.serviceName!,
        })
        .map((mounts) => `# Mounts: ${args.serviceName}\n\n\`\`\`json\n${JSON.stringify(mounts, null, 2)}\n\`\`\``),
    )
    .case("getDefaultCommand", () =>
      client
        .get<string>("compose.getDefaultCommand", { composeId: args.composeId! })
        .map((command) => `Default command: ${command}`),
    )
    .case("cancelDeployment", () =>
      client
        .post<unknown>("compose.cancelDeployment", { composeId: args.composeId! })
        .map(() => `Compose ${args.composeId}: cancelDeployment completed.`),
    )
    .case("cleanQueues", () =>
      client
        .post<unknown>("compose.cleanQueues", { composeId: args.composeId! })
        .map(() => `Compose ${args.composeId}: cleanQueues completed.`),
    )
    .case("killBuild", () =>
      client
        .post<unknown>("compose.killBuild", { composeId: args.composeId! })
        .map(() => `Compose ${args.composeId}: killBuild completed.`),
    )
    .case("refreshToken", () =>
      client
        .post<unknown>("compose.refreshToken", { composeId: args.composeId! })
        .map(() => `Compose ${args.composeId}: refreshToken completed.`),
    )
    .case("saveEnvironment", () =>
      envToSave(client, args)
        .flatMap((env) =>
          client.post<unknown>("compose.saveEnvironment", {
            composeId: args.composeId!,
            env,
            ...(args.createEnvFile !== undefined && { createEnvFile: args.createEnvFile }),
          } satisfies RequestBody<"compose-saveEnvironment">),
        )
        .map(() => `Environment saved for compose ${args.composeId}.`),
    )
    .case("setEnvVars", () =>
      client.get<DokployCompose>("compose.one", { composeId: args.composeId! }).flatMap((compose) => {
        const merged = mergeEnv(compose.env, args.set, args.unset)
        return client
          .post<unknown>("compose.saveEnvironment", { composeId: args.composeId!, env: merged.blob })
          .map(() => formatEnvMutation("compose", args.composeId!, merged))
      }),
    )
    .case("getEnvKeys", () =>
      client.get<DokployCompose>("compose.one", { composeId: args.composeId! }).map((compose) => {
        const keys = listEnvKeys(compose.env)
        return keys.length
          ? `# Env Keys for compose ${args.composeId} (${keys.length})\n\n${keys.join("\n")}\n\n(Values hidden — use getEnvValuesUnsafe to reveal.)`
          : `No env vars set for compose ${args.composeId}.`
      }),
    )
    .case("getEnvValuesUnsafe", () =>
      client.get<DokployCompose>("compose.one", { composeId: args.composeId! }).map((compose) => {
        const env = compose.env ?? ""
        return env
          ? `# Env (UNSAFE — values revealed) for compose ${args.composeId}\n\n\`\`\`\n${env}\n\`\`\`\n\nThis output contains plaintext secret values. They are now in the tool transcript and any retained agent logs. Prefer getEnvKeys + setEnvVars for routine work.`
          : `No env vars set for compose ${args.composeId}.`
      }),
    )
    .case("readLogs", () => {
      const params: Record<string, string> = {
        composeId: args.composeId!,
        containerId: args.containerId!,
      }
      if (args.tail !== undefined) params.tail = String(args.tail)
      if (args.since !== undefined) params.since = args.since
      if (args.search !== undefined) params.search = args.search
      return client
        .get<string>("compose.readLogs", params)
        .map((logs) => `# Compose Logs (${args.composeId} / ${args.containerId})\n\n\`\`\`\n${logs}\n\`\`\``)
    })
    .case("search", () =>
      client
        .get<unknown>(
          "compose.search",
          pickDefined(args, SEARCH_QUERY_FIELDS) as Record<string, string | number | boolean | undefined>,
        )
        .map((payload) => {
          const { items, total } = unwrapSearch<DokployCompose>(payload)
          return withSearchTotal(formatComposeList(items), items, total)
        }),
    )
    .case("setSource", () => setSource(client, args))
    .case("disconnectSource", () =>
      withArgs(args, ["composeId"], () =>
        client.get<DokployCompose>("compose.one", { composeId: args.composeId! }).flatMap((stored) =>
          stored.sourceType === "raw"
            ? IO.fail<ApiError>(
                ValidationError(
                  `Compose ${args.composeId} uses an inline file, not a git provider. Dokploy's disconnect would switch it to an empty GitHub source, so nothing was changed.`,
                ),
              )
            : client
                .post<unknown>("compose.disconnectGitProvider", {
                  composeId: args.composeId!,
                } satisfies RequestBody<"compose-disconnectGitProvider">)
                .map(
                  () =>
                    `Compose ${args.composeId} no longer builds from a git provider. Dokploy left its source as GitHub with no repository, so run setSource before the next deploy.`,
                ),
        ),
      ),
    )
    .case("clearDeployments", () =>
      withArgs(args, ["composeId"], () =>
        client
          .post<unknown>("compose.clearDeployments", {
            composeId: args.composeId!,
          } satisfies RequestBody<"compose-clearDeployments">)
          .map(() => `Deployment logs of compose ${args.composeId} deleted. The deployment records stay.`),
      ),
    )
    .case("templates", () =>
      client
        .get<ReadonlyArray<ComposeTemplate> | null>("compose.templates")
        .map((all) => formatTemplates(all ?? [], args)),
    )
    .case("deployTemplate", () =>
      withArgs(args, ["templateId", "environmentId"], () =>
        client
          .post<DeployedTemplate>("compose.deployTemplate", {
            id: args.templateId!,
            environmentId: args.environmentId!,
            ...(args.serverId && { serverId: args.serverId }),
          } satisfies RequestBody<"compose-deployTemplate">)
          .map((compose) => formatDeployedTemplate(args.templateId!, compose)),
      ),
    )
    .case("convertedCompose", () =>
      withArgs(args, ["composeId"], () =>
        client
          .get<string>("compose.getConvertedCompose", { composeId: args.composeId! })
          .map((yaml) =>
            !yaml || yaml.trim() === "null"
              ? `Compose ${args.composeId} has no compose file on the server yet. Deploy it once, then try again.`
              : `# Compose file as deployed (${args.composeId})\n\n\`\`\`yaml\n${capText(yaml)}\n\`\`\``,
          ),
      ),
    )
    .exhaustive()
}

/** Points a compose service at a git provider. compose.update takes a partial body. */
function setSource(client: Pick<DokployClient, "post">, input: ComposeArgs): IO<never, ApiError, string> {
  const args = withProviderId(input)
  const source = args.sourceType
  if (source === undefined || source === "raw")
    return IO.fail<ApiError>(
      ValidationError(
        "setSource requires sourceType github, gitlab, bitbucket, gitea, azure-devops or git. For raw, use update.",
      ),
    )
  return withArgs(args, ["composeId", ...SOURCE_REQUIRED[source]], () =>
    client
      .post<unknown>("compose.update", {
        composeId: args.composeId!,
        ...sourceFields(source, args, "compose"),
        ...(args.composePath !== undefined && { composePath: args.composePath }),
      } as RequestBody<"compose-update">)
      .map(
        () =>
          `Compose ${args.composeId} now builds from ${source} ${describeSource(source, args)}. Deploy it to build the new source.`,
      ),
  )
}

type ComposeTemplate = {
  id: string
  name?: string
  description?: string
  version?: string
  tags?: ReadonlyArray<string>
}

/** The catalogue holds hundreds of templates, so this filters and lists one line each. */
function formatTemplates(all: ReadonlyArray<ComposeTemplate>, args: ComposeArgs): string {
  const q = args.q?.toLowerCase()
  const tag = args.tag?.toLowerCase()
  const matches = all.filter(
    (t) =>
      (!tag || (t.tags ?? []).some((x) => x.toLowerCase() === tag)) &&
      (!q || [t.id, t.name, t.description, ...(t.tags ?? [])].some((x) => x?.toLowerCase().includes(q))),
  )
  if (matches.length === 0) return all.length === 0 ? "Dokploy returned no templates." : "No templates match."
  const limit = args.limit ?? 50
  const lines = matches
    .slice(0, limit)
    .map(
      (t) =>
        `- **${t.id}**${t.name && t.name !== t.id ? ` (${t.name})` : ""}${t.version ? ` v${t.version}` : ""}: ${t.description ?? ""}${t.tags?.length ? ` [${t.tags.join(", ")}]` : ""}`,
    )
  const more =
    matches.length > limit ? `\n\n(showing ${limit} of ${matches.length}; narrow with q or tag, or raise limit)` : ""
  return `# Compose templates (${matches.length} of ${all.length})\n\n${lines.join("\n")}${more}`
}

type DeployedTemplate = Wire<{
  composeId?: string
  name?: string
  appName?: string
  skippedDomains?: ReadonlyArray<string>
} | null>

/** Names what was made. The record also holds the generated env, which stays out of the transcript. */
function formatDeployedTemplate(templateId: string, compose: DeployedTemplate): string {
  const skipped = compose?.skippedDomains ?? []
  return [
    `Compose service created from template ${templateId}. It is not deployed yet: run deploy with its composeId.`,
    "",
    `- composeId: ${compose?.composeId ?? "(not returned)"}`,
    `- appName: ${compose?.appName ?? "(not returned)"}`,
    "- env: generated by the template; read it with getEnvKeys",
    ...(skipped.length ? [`- domains your role may not create, so skipped: ${skipped.join(", ")}`] : []),
  ].join("\n")
}

export function registerComposeTools(server: ToolServer) {
  server.addTool({
    name: "dokploy_compose",
    description:
      "Manage Docker Compose services. create: name+environmentId. get: composeId (metadata + masked env summary — never values). update: composeId+fields (supports sourceType, composeFile for raw/inline, git source fields, autoDeploy, createEnvFile, serviceNetworks). delete/start/stop/getDefaultCommand: composeId. deploy: composeId, redeploy?, freshVolumes? (DESTRUCTIVE: runs `docker compose down --volumes` first, deleting the service's volume data; docker-compose type only, ignored for stack) (note: first deploy on new services may fail — retry immediately). move: composeId+targetEnvironmentId. loadServices: composeId (must deploy first). loadMounts: composeId+serviceName. saveEnvironment: composeId, env? (full replace; omit to keep the stored env), createEnvFile? (also write a .env file next to the compose file). setEnvVars: composeId + set?/unset? (merge inside the server, masked confirmation only). getEnvKeys: composeId — KEY names only. getEnvValuesUnsafe: composeId — UNSAFE escape hatch that returns full KEY=VALUE pairs (output goes to the tool transcript). cancelDeployment/cleanQueues/killBuild/refreshToken: composeId. readLogs: composeId+containerId, tail?, since?, search?. search (as action): q|name|appName|description|projectId|environmentId + limit/offset. setSource: composeId+sourceType, then for github|gitlab|bitbucket|gitea|azure-devops owner+repository+branch+providerId (on azure-devops owner is the project; gitlab also gitlabProjectId+gitlabPathNamespace; find all of these with dokploy_git_provider), for git customGitUrl+branch (customGitSSHKeyId? for a private repo); composePath?, watchPaths?, enableSubmodules?, triggerType? (github). Takes effect on the next deploy. disconnectSource: composeId — clears the git provider fields and leaves sourceType github with no repository, so run setSource before the next deploy; refused for a raw (inline) service. clearDeployments: composeId — deletes every deployment log file of the service, the latest one too; the deployment records stay. templates: q?, tag?, limit? (default 50) — Dokploy's ready-made services. deployTemplate: templateId+environmentId, serverId? — creates the service with generated env, mounts and domains; then deploy it. convertedCompose: composeId — the compose file with Dokploy's domain labels, as deploy runs it (may contain inline secrets). Note: the API's search index is narrower than the project tree — it can return fewer results than dokploy_project/dokploy_overview list, so use it to find a known service, not to inventory.",
    parameters: z.object({
      action: z.enum(ACTIONS),
      composeId: z.string().optional(),
      name: z.string().optional(),
      environmentId: z.string().optional(),
      description: z.string().optional(),
      composeType: z.string().optional().describe("docker-compose or stack"),
      createEnvFile: z
        .boolean()
        .optional()
        .describe("update/saveEnvironment: also write the env out to a .env file beside the compose file"),
      serviceNetworks: z
        .array(
          z.object({
            serviceName: z.string(),
            networkIds: z.array(z.string()),
            detachDokployNetwork: z.boolean(),
            attachDokployNetwork: z.boolean().optional(),
          }),
        )
        .optional()
        .describe(
          "update: per-service Docker network attachments. serviceName, networkIds and detachDokployNetwork are required per entry (see dokploy_network list for IDs).",
        ),
      composeFile: z
        .string()
        .optional()
        .describe("Docker Compose YAML content (for sourceType: raw, set this to the inline compose file)"),
      serverId: z.string().optional(),
      env: z
        .string()
        .optional()
        .describe(
          "Environment variables as KEY=VALUE pairs, one per line. Example: 'DB_HOST=localhost\\nDB_PORT=5432'. Used by saveEnvironment (full replace). Omit to keep the stored env; pass \"\" to clear it.",
        ),
      set: z.string().optional().describe("setEnvVars: KEY=VALUE pairs to upsert, one per line."),
      unset: z.array(z.string()).optional().describe("setEnvVars: list of KEY names to remove."),
      command: z.string().optional(),
      sourceType: z
        .enum([...GIT_SOURCES, "raw"])
        .optional()
        .describe(
          "setSource: github | gitlab | bitbucket | gitea | azure-devops | git. update: raw with composeFile (inline YAML); setSource maps the git providers' fields for you.",
        ),
      customGitUrl: z.string().optional().describe("Custom git repository URL"),
      customGitBranch: z.string().optional().describe("Custom git branch"),
      repository: z.string().optional().describe("Repository name"),
      branch: z.string().optional().describe("Branch name"),
      owner: z.string().optional().describe("Repository owner: user, org, group or workspace"),
      githubId: z.string().optional().describe("GitHub provider ID (same as providerId for github)"),
      ...GIT_SOURCE_PARAMS,
      isolatedDeployment: z
        .boolean()
        .optional()
        .describe("update: deploy on a network of its own, with the appName added to service and volume names"),
      templateId: z.string().optional().describe("deployTemplate: template id from templates, e.g. plausible"),
      tag: z.string().optional().describe("templates: only templates with this tag"),
      composePath: z.string().optional().describe("Path to compose file in repo"),
      autoDeploy: z.boolean().optional().describe("Enable auto-deploy on git push"),
      appName: z.string().optional().describe("Internal app name"),
      deleteVolumes: z.boolean().optional(),
      redeploy: z.boolean().optional(),
      freshVolumes: z
        .boolean()
        .optional()
        .describe("deploy: delete the service's volumes before deploying — destroys their data"),
      title: z.string().optional(),
      deployDescription: z.string().optional(),
      targetEnvironmentId: z.string().optional(),
      type: z.string().optional(),
      serviceName: z.string().optional(),
      containerId: z
        .string()
        .regex(/^[a-zA-Z0-9.\-_]+$/)
        .optional()
        .describe("Container ID for readLogs (use dokploy_docker findContainers to discover)"),
      tail: z.number().int().min(1).max(10000).optional().describe("Number of recent log lines (default 100)"),
      since: z
        .string()
        .regex(/^(all|\d+[smhd])$/)
        .optional()
        .describe("Time range: 'all' or a duration like '30m', '1h', '7d'"),
      search: z
        .string()
        .regex(/^[a-zA-Z0-9 ._-]{0,500}$/)
        .optional()
        .describe("Filter log lines by substring"),
      q: z.string().optional().describe("search: freeform query; templates: text to match"),
      projectId: z.string().optional().describe("search: filter to a project"),
      limit: z.number().int().min(1).max(100).optional().describe("search: max results (default 20)"),
      offset: z.number().int().min(0).optional().describe("search: pagination offset"),
    }),
    execute: async (args) => {
      const either = await buildComposeProgram(getDokployClient(), args).run()
      if (either.isRight()) return either.value
      // eslint-disable-next-line functype/prefer-either -- intentional boundary throw for SomaMCP error classification.
      throw new Error(formatApiError(either.value))
    },
  })
}
