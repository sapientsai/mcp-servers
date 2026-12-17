import { IO, Match } from "functype"
import { z } from "zod"

import type { DokployClient } from "../client/dokploy-client"
import { getDokployClient } from "../client/dokploy-client"
import type { ApiError } from "../client/errors"
import { formatApiError, ValidationError } from "../client/errors"
import type { DokployServer } from "../types"
import { formatServer, formatServerList } from "../utils/formatters"
import { capText, jsonSection, pickDefined, saveWhole, withArgs } from "./tool-utils"
import type { ToolServer } from "./types"

const ACTIONS = [
  "list",
  "get",
  "create",
  "update",
  "remove",
  "count",
  "publicIp",
  "getMetrics",
  "getServices",
  "setupLog",
  "swarmNodes",
  "swarmNodeInfo",
  "swarmServices",
  "swarmContainerStats",
] as const

/** Read-only Swarm views. serverId picks a remote server; without it they read Dokploy's own host. */
const SWARM_VIEWS = {
  swarmNodes: { path: "swarm.getNodes", title: "Swarm nodes" },
  swarmServices: { path: "swarm.getNodeApps", title: "Swarm services" },
  swarmContainerStats: { path: "swarm.getContainerStats", title: "Container stats" },
} as const

// enableDockerCleanup is optional in the API, but Dokploy reads a missing one as true and schedules
// the cleanup job, so leaving it out would turn cleanup on.
const WHOLE_FIELDS = [
  "name",
  "description",
  "ipAddress",
  "port",
  "username",
  "sshKeyId",
  "serverType",
  "enableDockerCleanup",
] as const

type ServerArgs = {
  action: (typeof ACTIONS)[number]
  serverId?: string
  name?: string
  ipAddress?: string
  port?: number
  username?: string
  sshKeyId?: string
  serverType?: "deploy" | "build"
  enableDockerCleanup?: boolean
  description?: string
  url?: string
  token?: string
  dataPoints?: string
  nodeId?: string
}

/** Node details can carry a join token in some Docker versions, so it is cut here too. */
const swarmSection = (title: string, value: unknown): string =>
  capText(
    withoutJoinTokens(
      jsonSection(title, value, `Dokploy returned no ${title.toLowerCase()}. Is Swarm set up on this server?`),
    ),
  )

function swarmView(
  client: Pick<DokployClient, "get">,
  view: keyof typeof SWARM_VIEWS,
  serverId: string | undefined,
): IO<never, ApiError, string> {
  const { path, title } = SWARM_VIEWS[view]
  return client.get<unknown>(path, serverId ? { serverId } : undefined).map((value) => swarmSection(title, value))
}

/** Setup runs `docker swarm init`, which prints a token that lets any machine join the Swarm. */
const withoutJoinTokens = (log: string): string => log.replace(/SWMTKN-\S+/g, "[Swarm join token removed]")

export function buildServerProgram(
  client: Pick<DokployClient, "get" | "post">,
  args: ServerArgs,
): IO<never, ApiError, string> {
  return Match(args.action)
    .case("list", () => client.get<ReadonlyArray<DokployServer>>("server.all").map(formatServerList))
    .case("get", () =>
      client
        .get<DokployServer>("server.one", { serverId: args.serverId! })
        .map((srv) => `# Server Details\n\n${formatServer(srv)}`),
    )
    .case("create", () =>
      withArgs(args, ["name", "ipAddress", "port", "username", "sshKeyId", "serverType"], () =>
        client
          .post<DokployServer>("server.create", {
            name: args.name!,
            ipAddress: args.ipAddress!,
            port: args.port!,
            username: args.username!,
            sshKeyId: args.sshKeyId!,
            serverType: args.serverType!,
            description: args.description ?? null,
            ...pickDefined(args, ["enableDockerCleanup"]),
          })
          .map((srv) => `# Server Created\n\n${formatServer(srv)}`),
      ),
    )
    .case("update", () =>
      withArgs(args, ["serverId"], () =>
        saveWhole(client, args, { path: "server.one", params: { serverId: args.serverId! } }, WHOLE_FIELDS, (body) =>
          client
            .post<unknown>("server.update", { serverId: args.serverId!, ...body })
            .map(() => `Server ${args.serverId} updated.`),
        ),
      ),
    )
    .case("remove", () =>
      client.post<unknown>("server.remove", { serverId: args.serverId! }).map(() => `Server ${args.serverId} removed.`),
    )
    .case("count", () => client.get<number>("server.count").map((count) => `Total servers: ${count}`))
    .case("publicIp", () => client.get<string>("server.publicIp").map((ip) => `Public IP: ${ip}`))
    .case("getMetrics", () =>
      client
        .get<unknown>("server.getServerMetrics", {
          url: args.url!,
          token: args.token!,
          ...(args.dataPoints && { dataPoints: args.dataPoints }),
        })
        .map((metrics) => `# Server Metrics\n\n\`\`\`json\n${JSON.stringify(metrics, null, 2)}\n\`\`\``),
    )
    .case("getServices", () => {
      if (!args.serverId) return IO.fail<ApiError>(ValidationError("getServices requires serverId"))
      return client
        .get<unknown>("server.getServices", { serverId: args.serverId })
        .map((services) => jsonSection(`Services on server ${args.serverId}`, services, "No services on this server."))
    })
    .case("setupLog", () =>
      withArgs(args, ["serverId"], () =>
        client
          .get<{ status?: string; log?: string } | null>("server.setupLog", { serverId: args.serverId! })
          .map((setup) =>
            setup == null
              ? "No setup has run on this server."
              : `# Setup log — server ${args.serverId} (${setup.status ?? "unknown"})\n\n${withoutJoinTokens(capText(setup.log ?? "")) || "(empty log)"}`,
          ),
      ),
    )
    .case("swarmNodes", () => swarmView(client, "swarmNodes", args.serverId))
    .case("swarmServices", () => swarmView(client, "swarmServices", args.serverId))
    .case("swarmContainerStats", () => swarmView(client, "swarmContainerStats", args.serverId))
    .case("swarmNodeInfo", () =>
      withArgs(args, ["nodeId"], () =>
        client
          .get<unknown>("swarm.getNodeInfo", {
            nodeId: args.nodeId!,
            ...(args.serverId && { serverId: args.serverId }),
          })
          .map((value) => swarmSection(`Swarm node ${args.nodeId}`, value)),
      ),
    )
    .exhaustive()
}

export function registerServerTools(server: ToolServer) {
  server.addTool({
    name: "dokploy_server",
    description:
      "Manage servers. list/count/publicIp: no params. get: serverId. create: name+ipAddress+port+username+sshKeyId+serverType. update: serverId + only the fields to change. remove: serverId. getMetrics: url+token. getServices: serverId — the applications, compose services and databases deployed on that server, with their projects (check before removing a server). setupLog: serverId — status and output of that server's last setup run, with Swarm join tokens removed. Swarm, read-only, serverId? (Dokploy's own host if left out): swarmNodes (each node's id, role, state and availability), swarmNodeInfo (nodeId — docker node inspect), swarmServices (the services the Swarm runs, with replicas), swarmContainerStats (CPU, memory and network per container).",
    parameters: z.object({
      action: z.enum(ACTIONS),
      serverId: z.string().optional(),
      name: z.string().optional(),
      ipAddress: z.string().optional(),
      port: z.number().optional(),
      username: z.string().optional(),
      sshKeyId: z.string().optional(),
      serverType: z.enum(["deploy", "build"]).optional().describe("deploy | build"),
      description: z.string().optional(),
      enableDockerCleanup: z
        .boolean()
        .optional()
        .describe("create/update: prune unused Docker data on a schedule. On by default for a new server"),
      url: z.string().optional(),
      token: z.string().optional(),
      dataPoints: z.string().optional(),
      nodeId: z.string().optional().describe("swarmNodeInfo: from swarmNodes"),
    }),
    execute: async (args) => {
      const either = await buildServerProgram(getDokployClient(), args).run()
      if (either.isRight()) return either.value
      // eslint-disable-next-line functype/prefer-either -- intentional boundary throw for SomaMCP error classification.
      throw new Error(formatApiError(either.value))
    },
  })
}
