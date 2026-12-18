import { IO, Match } from "functype"
import { z } from "zod"

import type { DokployClient } from "../client/dokploy-client"
import { getDokployClient, getOrganizationId } from "../client/dokploy-client"
import type { ApiError } from "../client/errors"
import { formatApiError, ValidationError } from "../client/errors"
import type { RequestBody } from "../generated"
import type { DokployCertificate, DokployPort, DokploySecurity } from "../types"
import { pickDefined, saveWhole, withArgs } from "./tool-utils"
import type { ToolServer } from "./types"

const ACTIONS = [
  "createPort",
  "updatePort",
  "deletePort",
  "createAuth",
  "updateAuth",
  "deleteAuth",
  "listCerts",
  "getCert",
  "createCert",
  "updateCert",
  "removeCert",
] as const

// Both updates replace the whole record, so what the caller leaves out is read back first.
const PORT_FIELDS = ["publishedPort", "targetPort", "protocol", "publishMode"] as const
const AUTH_FIELDS = ["username", "password"] as const

type InfraArgs = {
  action: (typeof ACTIONS)[number]
  applicationId?: string
  publishedPort?: number
  targetPort?: number
  protocol?: "tcp" | "udp"
  publishMode?: "ingress" | "host"
  portId?: string
  username?: string
  password?: string
  securityId?: string
  certificateId?: string
  name?: string
  certificateData?: string
  privateKey?: string
  autoRenew?: boolean
  serverId?: string
}

export function buildInfrastructureProgram(
  client: Pick<DokployClient, "get" | "post">,
  args: InfraArgs,
  resolveOrganizationId: () => IO<never, ApiError, string> = getOrganizationId,
): IO<never, ApiError, string> {
  return Match(args.action)
    .case("createPort", () =>
      client
        .post<DokployPort>("port.create", {
          applicationId: args.applicationId!,
          publishedPort: args.publishedPort!,
          targetPort: args.targetPort!,
          protocol: args.protocol ?? "tcp",
          publishMode: args.publishMode ?? "ingress",
        })
        .map((port) => `Port mapping created: ${port.publishedPort} -> ${port.targetPort} (ID: ${port.portId})`),
    )
    .case("updatePort", () =>
      withArgs(args, ["portId"], () =>
        saveWhole(client, args, { path: "port.one", params: { portId: args.portId! } }, PORT_FIELDS, (body) =>
          client
            .post<unknown>("port.update", { portId: args.portId!, ...body } as RequestBody<"port-update">)
            .map(
              () =>
                `Port mapping ${args.portId} is now ${String(body.publishedPort)} -> ${String(body.targetPort)} (${String(body.protocol)}, ${String(body.publishMode)}).`,
            ),
        ),
      ),
    )
    .case("deletePort", () =>
      client
        .post<unknown>("port.delete", { portId: args.portId! } satisfies RequestBody<"port-delete">)
        .map(() => `Port mapping ${args.portId} deleted.`),
    )
    .case("createAuth", () =>
      client
        .post<DokploySecurity>("security.create", {
          applicationId: args.applicationId!,
          username: args.username!,
          password: args.password!,
        })
        .map((security) => `Basic auth created for application ${args.applicationId} (ID: ${security.securityId})`),
    )
    .case("updateAuth", () =>
      withArgs(args, ["securityId"], () =>
        saveWhole(
          client,
          args,
          { path: "security.one", params: { securityId: args.securityId! } },
          AUTH_FIELDS,
          (body) =>
            client
              .post<unknown>("security.update", {
                securityId: args.securityId!,
                username: String(body.username),
                password: String(body.password),
              } satisfies RequestBody<"security-update">)
              .map(
                () => `Basic auth ${args.securityId} updated for user ${String(body.username)}. Password not echoed.`,
              ),
        ),
      ),
    )
    .case("deleteAuth", () =>
      client
        .post<unknown>("security.delete", {
          securityId: args.securityId!,
        } satisfies RequestBody<"security-delete">)
        .map(() => `Security credentials ${args.securityId} deleted.`),
    )
    .case("listCerts", () =>
      client.get<ReadonlyArray<DokployCertificate>>("certificates.all").map((certs) => {
        if (certs.length === 0) return "No certificates found."
        const lines = certs.map((c) => `- **${c.name}** (ID: ${c.certificateId}) | Auto-renew: ${c.autoRenew ?? "N/A"}`)
        return `# Certificates (${certs.length})\n\n${lines.join("\n")}`
      }),
    )
    .case("getCert", () =>
      client
        .get<DokployCertificate>("certificates.one", { certificateId: args.certificateId! })
        .map(
          (cert) =>
            `# Certificate: ${cert.name}\n\n- ID: ${cert.certificateId}\n- Auto-renew: ${cert.autoRenew ?? "N/A"}`,
        ),
    )
    .case("createCert", () =>
      resolveOrganizationId().flatMap((organizationId) => {
        const body: Record<string, unknown> = {
          name: args.name!,
          certificateData: args.certificateData!,
          privateKey: args.privateKey!,
          organizationId,
        }
        if (args.autoRenew !== undefined) body.autoRenew = args.autoRenew
        if (args.serverId) body.serverId = args.serverId
        return client
          .post<DokployCertificate>("certificates.create", body)
          .map((cert) => `Certificate "${cert.name}" created (ID: ${cert.certificateId}).`)
      }),
    )
    .case("updateCert", () =>
      withArgs(args, ["certificateId"], () => {
        const fields = pickDefined(args, ["name", "certificateData", "privateKey"])
        return Object.keys(fields).length === 0
          ? IO.fail<ApiError>(ValidationError("updateCert needs at least one of name, certificateData, privateKey"))
          : client
              .post<unknown>("certificates.update", { certificateId: args.certificateId!, ...fields })
              .map(() => `Certificate ${args.certificateId} updated (${Object.keys(fields).join(", ")}).`)
      }),
    )
    .case("removeCert", () =>
      client
        .post<unknown>("certificates.remove", {
          certificateId: args.certificateId!,
        } satisfies RequestBody<"certificates-remove">)
        .map(() => `Certificate ${args.certificateId} removed.`),
    )
    .exhaustive()
}

export function registerInfrastructureTools(server: ToolServer) {
  server.addTool({
    name: "dokploy_infrastructure",
    description:
      "Manage ports, auth, certs. createPort: applicationId+publishedPort+targetPort, protocol? (tcp by default, or udp), publishMode? (ingress by default, or host). updatePort: portId + any of publishedPort, targetPort, protocol, publishMode; the rest keep their values. deletePort: portId. createAuth: applicationId+username+password. updateAuth: securityId + username? and/or password? (never echoed). deleteAuth: securityId. listCerts: all. getCert: certificateId. createCert: name+certificateData+privateKey. updateCert: certificateId + any of name, certificateData, privateKey. removeCert: certificateId. Port and auth IDs show on dokploy_application get.",
    parameters: z.object({
      action: z.enum(ACTIONS),
      applicationId: z.string().optional(),
      publishedPort: z.number().optional(),
      targetPort: z.number().optional(),
      protocol: z.enum(["tcp", "udp"]).optional(),
      publishMode: z.enum(["ingress", "host"]).optional(),
      portId: z.string().optional(),
      username: z.string().optional(),
      password: z.string().optional(),
      securityId: z.string().optional(),
      certificateId: z.string().optional(),
      name: z.string().optional(),
      certificateData: z.string().optional().describe("PEM format"),
      privateKey: z.string().optional().describe("PEM format"),
      autoRenew: z.boolean().optional(),
      serverId: z.string().optional(),
    }),
    execute: async (args) => {
      const either = await buildInfrastructureProgram(getDokployClient(), args).run()
      if (either.isRight()) return either.value
      // eslint-disable-next-line functype/prefer-either -- intentional boundary throw for SomaMCP error classification.
      throw new Error(formatApiError(either.value))
    },
  })
}
