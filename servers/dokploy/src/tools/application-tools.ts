import type { Wire } from "functype"
import { IO, Match } from "functype"
import { z } from "zod"

import type { DokployClient } from "../client/dokploy-client"
import { getDokployClient } from "../client/dokploy-client"
import type { ApiError } from "../client/errors"
import { formatApiError, ValidationError } from "../client/errors"
import type { RequestBody } from "../generated"
import type { DokployApplication } from "../types"
import { formatApplication, formatApplicationList } from "../utils/formatters"
import type { MetricRange, ServiceMetrics } from "../utils/metrics"
import { DEFAULT_RANGE, formatServiceMetrics, METRIC_RANGES } from "../utils/metrics"
import type { GitSource, GitSourceArgs } from "./git-source"
import {
  describeSource,
  GIT_SOURCE_PARAMS,
  GIT_SOURCES,
  SOURCE_REQUIRED,
  sourceFields,
  withProviderId,
} from "./git-source"
import type { LogDriver, ResourceLimits } from "./tool-utils"
import {
  capText,
  formatEnvMutation,
  jsonSection,
  listEnvKeys,
  LOG_DRIVER_SCHEMA,
  mergeEnv,
  pickDefined,
  resourceLimits,
  saveWhole,
  unwrapSearch,
  withArgs,
  withSearchTotal,
} from "./tool-utils"
import type { ToolServer } from "./types"

const ACTIONS = [
  "create",
  "get",
  "update",
  "move",
  "deploy",
  "start",
  "stop",
  "delete",
  "markRunning",
  "refreshToken",
  "cleanQueues",
  "killBuild",
  "cancelDeployment",
  "reload",
  "saveEnvironment",
  "setEnvVars",
  "getEnvKeys",
  "getEnvValuesUnsafe",
  "saveBuildType",
  "traefikConfig",
  "readMonitoring",
  "readLogs",
  "search",
  "deployNginxQuickstart",
  "highAvailabilityStatus",
  "highAvailabilityReplicas",
  "setHighAvailability",
  "rebalanceHighAvailability",
  "setSource",
  "disconnectSource",
  "clearDeployments",
] as const

const SEARCH_QUERY_FIELDS = [
  "q",
  "name",
  "appName",
  "description",
  "repository",
  "owner",
  "dockerImage",
  "projectId",
  "environmentId",
  "limit",
  "offset",
] as const

const BUILD_FIELDS = [
  "buildType",
  "dockerfile",
  "dockerContextPath",
  "dockerBuildStage",
  "herokuVersion",
  "railpackVersion",
] as const

const UPDATE_FIELDS = [
  "name",
  "description",
  "dockerImage",
  "command",
  "replicas",
  "autoDeploy",
  "sourceType",
  "repository",
  "owner",
  "branch",
  "customGitUrl",
  "customGitBranch",
  "githubId",
  "networkIds",
  "detachDokployNetwork",
  "logDriverSwarm",
  "rollbackActive",
  "rollbackRegistryId",
] as const

type ApplicationArgs = GitSourceArgs & {
  action: (typeof ACTIONS)[number]
  applicationId?: string
  name?: string
  environmentId?: string
  description?: string
  serverId?: string
  targetEnvironmentId?: string
  redeploy?: boolean
  title?: string
  deployDescription?: string
  dockerImage?: string
  command?: string
  memoryLimit?: number
  cpuLimit?: number
  shmSize?: ResourceLimits["shmSize"]
  logDriverSwarm?: LogDriver
  replicas?: number
  autoDeploy?: boolean
  appName?: string
  sourceType?: GitSource | "docker"
  customGitBranch?: string
  registryUsername?: string
  registryPassword?: string
  registryUrl?: string
  rollbackActive?: boolean
  rollbackRegistryId?: Wire<string | null>
  networkIds?: ReadonlyArray<string>
  detachDokployNetwork?: boolean
  env?: string
  set?: string
  unset?: ReadonlyArray<string>
  buildArgs?: string
  buildSecrets?: string
  createEnvFile?: boolean
  buildType?: "dockerfile" | "heroku_buildpacks" | "paketo_buildpacks" | "nixpacks" | "static" | "railpack"
  dockerfile?: string
  dockerContextPath?: string
  dockerBuildStage?: string
  publishDirectory?: string
  herokuVersion?: string
  railpackVersion?: string
  isStaticSpa?: boolean
  traefikConfig?: string
  range?: MetricRange
  tail?: number
  since?: string
  search?: string
  q?: string
  projectId?: string
  limit?: number
  offset?: number
  enabled?: boolean
  workersOnly?: boolean
}

/**
 * Body for application.saveEnvironment. The endpoint replaces env, buildArgs,
 * buildSecrets and createEnvFile together, so every field the caller did not
 * pass is sent back as Dokploy has it stored. Defaulting them to "" wiped an
 * application's build args on any env write.
 *
 * Fails when the caller left out buildArgs or buildSecrets and application.one
 * did not return that field: sending null there would clear a value this
 * server never saw.
 */
function envSaveBody(
  app: DokployApplication,
  args: ApplicationArgs,
  env: string | undefined,
): IO<never, ApiError, RequestBody<"application-saveEnvironment">> {
  const unseen = (["buildArgs", "buildSecrets"] as const).find((field) => args[field] === undefined && !(field in app))
  if (unseen)
    return IO.fail<ApiError>(
      ValidationError(
        `Dokploy did not return ${unseen} for application ${args.applicationId}, so it cannot be kept. Pass ${unseen} explicitly ("" for none).`,
      ),
    )
  return IO.succeed({
    applicationId: args.applicationId!,
    env: env ?? app.env ?? null,
    buildArgs: args.buildArgs ?? app.buildArgs ?? null,
    buildSecrets: args.buildSecrets ?? app.buildSecrets ?? null,
    createEnvFile: args.createEnvFile ?? app.createEnvFile ?? false,
  })
}

export function buildApplicationProgram(
  client: Pick<DokployClient, "get" | "post">,
  args: ApplicationArgs,
): IO<never, ApiError, string> {
  return Match(args.action)
    .case("create", () =>
      client
        .post<DokployApplication>("application.create", {
          name: args.name!,
          environmentId: args.environmentId!,
          ...(args.description && { description: args.description }),
          ...(args.serverId && { serverId: args.serverId }),
        } satisfies RequestBody<"application-create">)
        .map((app) => `# Application Created\n\n${formatApplication(app)}`),
    )
    .case("get", () =>
      client
        .get<DokployApplication>("application.one", { applicationId: args.applicationId! })
        .map((app) => `# Application Details\n\n${formatApplication(app)}`),
    )
    .case("update", () => {
      const body = { applicationId: args.applicationId!, ...pickDefined(args, UPDATE_FIELDS), ...resourceLimits(args) }
      return client
        .post<unknown>("application.update", body as RequestBody<"application-update">)
        .map(() => `Application ${args.applicationId} updated.`)
    })
    .case("move", () =>
      client
        .post<unknown>("application.move", {
          applicationId: args.applicationId!,
          targetEnvironmentId: args.targetEnvironmentId!,
        } satisfies RequestBody<"application-move">)
        .map(() => `Application ${args.applicationId} moved to environment ${args.targetEnvironmentId}.`),
    )
    .case("deploy", () => {
      const endpoint = args.redeploy ? "application.redeploy" : "application.deploy"
      const body: Record<string, unknown> = { applicationId: args.applicationId! }
      if (args.title) body.title = args.title
      if (args.deployDescription) body.description = args.deployDescription
      const verb = args.redeploy ? "Redeployment" : "Deployment"
      return client
        .post<unknown>(endpoint, body)
        .map(
          () =>
            `${verb} triggered for application ${args.applicationId}.\n\nNote: First deployments on new services may fail on Dokploy. If this fails, try deploying again immediately.`,
        )
    })
    .case("start", () =>
      client
        .post<unknown>("application.start", { applicationId: args.applicationId! })
        .map(() => `Application ${args.applicationId}: start completed.`),
    )
    .case("stop", () =>
      client
        .post<unknown>("application.stop", { applicationId: args.applicationId! })
        .map(() => `Application ${args.applicationId}: stop completed.`),
    )
    .case("delete", () =>
      client
        .post<unknown>("application.delete", { applicationId: args.applicationId! })
        .map(() => `Application ${args.applicationId}: delete completed.`),
    )
    .case("markRunning", () =>
      client
        .post<unknown>("application.markRunning", { applicationId: args.applicationId! })
        .map(() => `Application ${args.applicationId}: markRunning completed.`),
    )
    .case("refreshToken", () =>
      client
        .post<unknown>("application.refreshToken", { applicationId: args.applicationId! })
        .map(() => `Application ${args.applicationId}: refreshToken completed.`),
    )
    .case("cleanQueues", () =>
      client
        .post<unknown>("application.cleanQueues", { applicationId: args.applicationId! })
        .map(() => `Application ${args.applicationId}: cleanQueues completed.`),
    )
    .case("killBuild", () =>
      client
        .post<unknown>("application.killBuild", { applicationId: args.applicationId! })
        .map(() => `Application ${args.applicationId}: killBuild completed.`),
    )
    .case("cancelDeployment", () =>
      client
        .post<unknown>("application.cancelDeployment", { applicationId: args.applicationId! })
        .map(() => `Application ${args.applicationId}: cancelDeployment completed.`),
    )
    .case("reload", () =>
      client
        .post<unknown>("application.reload", {
          applicationId: args.applicationId!,
          appName: args.appName!,
        } satisfies RequestBody<"application-reload">)
        .map(() => `Application ${args.applicationId} reloaded.`),
    )
    .case("saveEnvironment", () =>
      client
        .get<DokployApplication>("application.one", { applicationId: args.applicationId! })
        .flatMap((app) => envSaveBody(app, args, args.env))
        .flatMap((body) => client.post<unknown>("application.saveEnvironment", body))
        .map(() => `Environment saved for application ${args.applicationId}.`),
    )
    .case("setEnvVars", () =>
      client.get<DokployApplication>("application.one", { applicationId: args.applicationId! }).flatMap((app) => {
        const merged = mergeEnv(app.env, args.set, args.unset)
        return envSaveBody(app, args, merged.blob)
          .flatMap((body) => client.post<unknown>("application.saveEnvironment", body))
          .map(() => formatEnvMutation("application", args.applicationId!, merged))
      }),
    )
    .case("getEnvKeys", () =>
      client.get<DokployApplication>("application.one", { applicationId: args.applicationId! }).map((app) => {
        const keys = listEnvKeys(app.env)
        return keys.length
          ? `# Env Keys for application ${args.applicationId} (${keys.length})\n\n${keys.join("\n")}\n\n(Values hidden — use getEnvValuesUnsafe to reveal.)`
          : `No env vars set for application ${args.applicationId}.`
      }),
    )
    .case("getEnvValuesUnsafe", () =>
      client.get<DokployApplication>("application.one", { applicationId: args.applicationId! }).map((app) => {
        const env = app.env ?? ""
        return env
          ? `# Env (UNSAFE — values revealed) for application ${args.applicationId}\n\n\`\`\`\n${env}\n\`\`\`\n\nThis output contains plaintext secret values. They are now in the tool transcript and any retained agent logs. Prefer getEnvKeys + setEnvVars for routine work.`
          : `No env vars set for application ${args.applicationId}.`
      }),
    )
    .case("saveBuildType", () =>
      withArgs(args, ["applicationId"], () =>
        saveWhole(
          client,
          args,
          { path: "application.one", params: { applicationId: args.applicationId! } },
          BUILD_FIELDS,
          (body) =>
            client
              .post<unknown>("application.saveBuildType", {
                applicationId: args.applicationId!,
                ...body,
                ...pickDefined(args, ["publishDirectory", "isStaticSpa"]),
              })
              .map(() => `Build settings saved for application ${args.applicationId} (${String(body.buildType)}).`),
        ),
      ),
    )
    .case("traefikConfig", () =>
      args.traefikConfig
        ? client
            .post<unknown>("application.updateTraefikConfig", {
              applicationId: args.applicationId!,
              traefikConfig: args.traefikConfig,
            } satisfies RequestBody<"application-updateTraefikConfig">)
            .map(() => `Traefik config updated for application ${args.applicationId}.`)
        : client
            .get<string>("application.readTraefikConfig", { applicationId: args.applicationId! })
            .map((config) => `# Traefik Config\n\n\`\`\`yaml\n${config}\n\`\`\``),
    )
    .case("readMonitoring", () =>
      withArgs(args, ["applicationId"], () => {
        const range = args.range ?? DEFAULT_RANGE
        const read = (appName: string): IO<never, ApiError, string> =>
          client
            .get<ServiceMetrics>("server.getAgentContainerMetrics", { serviceId: args.applicationId!, appName, range })
            .map((metrics) => capText(formatServiceMetrics(metrics, appName, range)))
        // Dokploy finds the server from the id, but still filters the containers by name.
        return args.appName
          ? read(args.appName)
          : client
              .get<DokployApplication>("application.one", { applicationId: args.applicationId! })
              .flatMap((app) => read(app.appName))
      }),
    )
    .case("readLogs", () => {
      const params: Record<string, string> = { applicationId: args.applicationId! }
      if (args.tail !== undefined) params.tail = String(args.tail)
      if (args.since !== undefined) params.since = args.since
      if (args.search !== undefined) params.search = args.search
      return client
        .get<string>("application.readLogs", params)
        .map((logs) => `# Application Logs (${args.applicationId})\n\n\`\`\`\n${logs}\n\`\`\``)
    })
    .case("deployNginxQuickstart", () => {
      if (!args.environmentId) return IO.fail<ApiError>(ValidationError("deployNginxQuickstart requires environmentId"))
      return client
        .post<{ applicationId?: string; domainUrl?: string } | null>("application.deployNginxQuickstart", {
          environmentId: args.environmentId,
          ...(args.serverId && { serverId: args.serverId }),
        } satisfies RequestBody<"application-deployNginxQuickstart">)
        .map(
          (result) =>
            `Nginx demo app ("Hello World", nginxdemos/hello) created in environment ${args.environmentId}; deployment queued.\n\n- applicationId: ${result?.applicationId ?? "(not returned)"}\n- URL: ${result?.domainUrl ?? "(not returned)"}`,
        )
    })
    .case("search", () =>
      client
        .get<unknown>(
          "application.search",
          pickDefined(args, SEARCH_QUERY_FIELDS) as Record<string, string | number | boolean | undefined>,
        )
        .map((payload) => {
          const { items, total } = unwrapSearch<DokployApplication>(payload)
          return withSearchTotal(formatApplicationList(items), items, total)
        }),
    )
    .case("highAvailabilityStatus", () =>
      withArgs(args, ["applicationId"], () =>
        client
          .get<unknown>("application.highAvailabilityStatus", {
            applicationId: args.applicationId!,
            ...(args.workersOnly !== undefined && { workersOnly: args.workersOnly }),
          })
          .map((status) => jsonSection("High Availability", status, "Dokploy returned no status.")),
      ),
    )
    .case("highAvailabilityReplicas", () =>
      withArgs(args, ["applicationId"], () =>
        client
          .get<unknown>("application.highAvailabilityReplicas", { applicationId: args.applicationId! })
          .map((replicas) => jsonSection("High Availability Replicas", replicas, "Dokploy returned no replicas.")),
      ),
    )
    .case("setHighAvailability", () =>
      withArgs(args, ["applicationId", "enabled"], () =>
        client
          .post<unknown>("application.setHighAvailability", {
            applicationId: args.applicationId!,
            enabled: args.enabled!,
            ...(args.workersOnly !== undefined && { workersOnly: args.workersOnly }),
          } satisfies RequestBody<"application-setHighAvailability">)
          .map(
            () => `High availability ${args.enabled ? "enabled" : "disabled"} for application ${args.applicationId}.`,
          ),
      ),
    )
    .case("rebalanceHighAvailability", () =>
      withArgs(args, ["applicationId"], () =>
        client
          .post<unknown>("application.rebalanceHighAvailability", {
            applicationId: args.applicationId!,
          } satisfies RequestBody<"application-rebalanceHighAvailability">)
          .map(() => `Replicas of application ${args.applicationId} are being spread across nodes again.`),
      ),
    )
    .case("setSource", () => setSource(client, args))
    .case("disconnectSource", () =>
      withArgs(args, ["applicationId"], () =>
        client.get<DokployApplication>("application.one", { applicationId: args.applicationId! }).flatMap((stored) =>
          stored.sourceType === "docker" || stored.sourceType === "drop"
            ? IO.fail<ApiError>(
                ValidationError(
                  `Application ${args.applicationId} builds from ${stored.sourceType === "docker" ? "a Docker image" : "an uploaded file"}, not a git provider. Dokploy's disconnect would switch it to an empty GitHub source, so nothing was changed.`,
                ),
              )
            : client
                .post<unknown>("application.disconnectGitProvider", {
                  applicationId: args.applicationId!,
                } satisfies RequestBody<"application-disconnectGitProvider">)
                .map(
                  () =>
                    `Application ${args.applicationId} no longer builds from a git provider. Dokploy left its source as GitHub with no repository, so run setSource before the next deploy.`,
                ),
        ),
      ),
    )
    .case("clearDeployments", () =>
      withArgs(args, ["applicationId"], () =>
        client
          .post<unknown>("application.clearDeployments", {
            applicationId: args.applicationId!,
          } satisfies RequestBody<"application-clearDeployments">)
          .map(() => `Deployment logs of application ${args.applicationId} deleted. The deployment records stay.`),
      ),
    )
    .exhaustive()
}

/**
 * Points an application at a git provider or a Docker image. application.update
 * takes a partial body and runs the same provider access check as Dokploy's
 * save*Provider routes, which each require every field of their provider.
 */
function setSource(client: Pick<DokployClient, "post">, input: ApplicationArgs): IO<never, ApiError, string> {
  const args = withProviderId(input)
  const source = args.sourceType
  if (source === undefined) return IO.fail<ApiError>(ValidationError("setSource requires sourceType"))
  if (source === "docker")
    return withArgs(args, ["applicationId", "dockerImage"], () =>
      client
        .post<unknown>("application.update", {
          applicationId: args.applicationId!,
          sourceType: "docker",
          dockerImage: args.dockerImage!,
          // Sent even when left out, so moving to a public image drops the old image's login.
          username: args.registryUsername ?? null,
          password: args.registryPassword ?? null,
          registryUrl: args.registryUrl ?? null,
        } as RequestBody<"application-update">)
        .map(() => `Application ${args.applicationId} now builds from image ${args.dockerImage}.`),
    )
  return withArgs(args, ["applicationId", ...SOURCE_REQUIRED[source]], () =>
    client
      .post<unknown>("application.update", {
        applicationId: args.applicationId!,
        ...sourceFields(source, args, "application"),
      } as RequestBody<"application-update">)
      .map(
        () =>
          `Application ${args.applicationId} now builds from ${source} ${describeSource(source, args)}. Deploy it to build the new source.`,
      ),
  )
}

export function registerApplicationTools(server: ToolServer) {
  server.addTool({
    name: "dokploy_application",
    description:
      "Manage applications. create: name+environmentId. get: applicationId (returns metadata + masked env summary — never values). update: applicationId+fields (supports sourceType, repository, owner, branch, customGitUrl, customGitBranch, githubId, dockerImage, networkIds, detachDokployNetwork, memoryLimit, cpuLimit, shmSize, logDriverSwarm, etc.). move: applicationId+targetEnvironmentId. deploy: applicationId, redeploy? (note: first deploy on new services may fail — retry immediately). start/stop/delete/markRunning/refreshToken/cleanQueues/killBuild/cancelDeployment: applicationId. reload: applicationId+appName. saveEnvironment: applicationId, env? (KEY=VALUE pairs, full replace; omit to keep the stored env). setEnvVars: applicationId + set? (KEY=VALUE pairs to upsert) + unset? (KEY names to remove) — read-modify-write inside the server; result is a masked confirmation with changed key names only. saveEnvironment and setEnvVars keep the stored buildArgs, buildSecrets and createEnvFile unless you pass them. getEnvKeys: applicationId — returns just the KEY names (no values). getEnvValuesUnsafe: applicationId — UNSAFE escape hatch that returns full KEY=VALUE pairs (use only when you need actual values; output goes to the tool transcript and any retained logs). saveBuildType: applicationId + any of buildType, dockerfile, dockerContextPath, dockerBuildStage, publishDirectory, herokuVersion, railpackVersion, isStaticSpa; the rest keep their stored values. traefikConfig: applicationId, traefikConfig? (omit to read). readMonitoring: applicationId, range? (1h|12h|24h|7d|30d, default 1h) — CPU, memory, network and disk over time (needs Dokploy v0.31.13+ and its monitoring agent, set up in Dokploy's UI). readLogs: applicationId, tail? (default 100), since? ('all' or duration like '1h'), search? (substring filter). search: any of q|name|appName|description|repository|owner|dockerImage|projectId|environmentId + limit/offset. deployNginxQuickstart: environmentId, serverId? — creates and deploys a \"Hello World\" nginx demo app on a generated traefik.me domain (Dokploy's onboarding smoke test). High availability (Swarm, v0.31.12+): highAvailabilityStatus (applicationId, workersOnly? — what is enabled, and which checks block enabling it), highAvailabilityReplicas (applicationId — where each replica runs), setHighAvailability (applicationId+enabled, workersOnly? defaults to false on every call), rebalanceHighAvailability (applicationId). setSource: applicationId+sourceType, then for github|gitlab|bitbucket|gitea|azure-devops owner+repository+branch+providerId (on azure-devops owner is the project; gitlab also gitlabProjectId+gitlabPathNamespace; find all of these with dokploy_git_provider), for git customGitUrl+branch (customGitSSHKeyId? for a private repo), for docker dockerImage (registryUsername?/registryPassword?/registryUrl? for a private image; leaving them out clears a stored login); buildPath?, watchPaths?, enableSubmodules?, triggerType? (github). Takes effect on the next deploy. disconnectSource: applicationId — clears every git provider field and leaves sourceType github with no repository, so run setSource before the next deploy; refused for a Docker image or uploaded source. clearDeployments: applicationId — deletes every deployment log file of the application, the latest one too; the deployment records stay. Note: the API's search index is narrower than the project tree — it can return fewer results than dokploy_project/dokploy_overview list, so use it to find a known service, not to inventory.",
    parameters: z.object({
      action: z.enum(ACTIONS),
      applicationId: z.string().optional(),
      name: z.string().optional(),
      environmentId: z.string().optional(),
      description: z.string().optional(),
      serverId: z.string().optional(),
      targetEnvironmentId: z.string().optional(),
      redeploy: z.boolean().optional(),
      title: z.string().optional(),
      deployDescription: z.string().optional().describe("Deploy description (maps to API description field)"),
      dockerImage: z.string().optional(),
      command: z.string().optional(),
      memoryLimit: z.number().int().optional().describe("Bytes, e.g. 1073741824 for 1 GB"),
      cpuLimit: z.number().int().optional().describe("Nano-CPUs, e.g. 2000000000 for 2 CPUs"),
      shmSize: z.number().int().positive().nullable().optional().describe("update: /dev/shm in bytes; null clears it"),
      logDriverSwarm: LOG_DRIVER_SCHEMA.optional().describe(
        "update: Docker log driver, e.g. {Name:'json-file',Options:{'max-size':'10m'}}; null clears it",
      ),
      replicas: z.number().optional(),
      autoDeploy: z.boolean().optional(),
      appName: z.string().optional(),
      range: z.enum(METRIC_RANGES).optional().describe("readMonitoring: how far back (default 1h)"),
      sourceType: z
        .enum([...GIT_SOURCES, "docker"])
        .optional()
        .describe(
          "setSource: github | gitlab | bitbucket | gitea | azure-devops | git | docker. update also takes it, but setSource maps the provider's fields for you.",
        ),
      repository: z.string().optional().describe("Repository name"),
      owner: z.string().optional().describe("Repository owner: user, org, group or workspace"),
      branch: z.string().optional().describe("Branch name"),
      buildPath: z.string().optional().describe("setSource: folder in the repo to build from (default /)"),
      ...GIT_SOURCE_PARAMS,
      registryUsername: z.string().optional().describe("setSource docker: registry login for a private image"),
      registryPassword: z.string().optional().describe("setSource docker: registry password; never echoed"),
      registryUrl: z.string().optional().describe("setSource docker: registry host, if not Docker Hub"),
      rollbackActive: z
        .boolean()
        .optional()
        .describe(
          "update: keep each build's image in rollbackRegistryId so dokploy_deployment rollback can return to it",
        ),
      rollbackRegistryId: z
        .string()
        .nullable()
        .optional()
        .describe("update: registry that holds rollback images (dokploy_registry)"),
      customGitUrl: z.string().optional().describe("Custom git repository URL (for sourceType: git)"),
      networkIds: z
        .array(z.string())
        .optional()
        .describe("update: Docker network IDs to attach this application to (see dokploy_network list)"),
      detachDokployNetwork: z
        .boolean()
        .optional()
        .describe("update: detach from the default dokploy-network, leaving only networkIds"),
      customGitBranch: z.string().optional().describe("Branch for custom git source"),
      githubId: z.string().optional().describe("GitHub App provider ID for private repo access"),
      env: z
        .string()
        .optional()
        .describe(
          "Environment variables as KEY=VALUE pairs, one per line. Example: 'DB_HOST=localhost\\nDB_PORT=5432'. Used by saveEnvironment (full replace).",
        ),
      set: z
        .string()
        .optional()
        .describe("setEnvVars: KEY=VALUE pairs to upsert, one per line. Existing keys retain order; new keys append."),
      unset: z
        .array(z.string())
        .optional()
        .describe("setEnvVars: list of KEY names to remove. Unknown keys are silently skipped."),
      buildArgs: z
        .string()
        .optional()
        .describe(
          'saveEnvironment/setEnvVars: build-time args as KEY=VALUE pairs, one per line (full replace). Omit to keep the stored build args; pass "" to clear them.',
        ),
      buildSecrets: z
        .string()
        .optional()
        .describe(
          'saveEnvironment/setEnvVars: build secrets as KEY=VALUE pairs, one per line (full replace). Omit to keep the stored ones; pass "" to clear them.',
        ),
      createEnvFile: z
        .boolean()
        .optional()
        .describe(
          "saveEnvironment/setEnvVars: write the env to a .env file at build time. Omit to keep the stored setting.",
        ),
      buildType: z
        .enum(["dockerfile", "heroku_buildpacks", "paketo_buildpacks", "nixpacks", "static", "railpack"])
        .optional()
        .describe("dockerfile | heroku_buildpacks | paketo_buildpacks | nixpacks | static | railpack"),
      dockerfile: z.string().optional(),
      dockerContextPath: z.string().optional(),
      dockerBuildStage: z.string().optional(),
      publishDirectory: z.string().optional(),
      herokuVersion: z.string().optional().describe("heroku_buildpacks only"),
      railpackVersion: z.string().optional().describe("railpack only"),
      isStaticSpa: z.boolean().optional().describe("static only: serve index.html for unknown paths"),
      traefikConfig: z.string().optional().describe("New config content (omit to read current)"),
      tail: z
        .number()
        .int()
        .min(1)
        .max(10000)
        .optional()
        .describe("Number of recent log lines to return (default 100)"),
      since: z
        .string()
        .regex(/^(all|\d+[smhd])$/)
        .optional()
        .describe("Time range: 'all' or a duration like '30m', '1h', '7d'"),
      search: z
        .string()
        .regex(/^[a-zA-Z0-9 ._-]{0,500}$/)
        .optional()
        .describe("Filter log lines by substring (alphanumeric + ' ._-' only)"),
      q: z.string().optional().describe("search: freeform query across name/appName/description/repository/owner"),
      projectId: z.string().optional().describe("search: filter to a project"),
      limit: z.number().int().min(1).max(100).optional().describe("search: max results (default 20)"),
      offset: z.number().int().min(0).optional().describe("search: pagination offset"),
      enabled: z.boolean().optional().describe("setHighAvailability"),
      workersOnly: z.boolean().optional().describe("High availability: keep replicas off manager nodes"),
    }),
    execute: async (args) => {
      const either = await buildApplicationProgram(getDokployClient(), args).run()
      if (either.isRight()) return either.value
      // eslint-disable-next-line functype/prefer-either -- intentional boundary throw for SomaMCP error classification.
      throw new Error(formatApiError(either.value))
    },
  })
}
