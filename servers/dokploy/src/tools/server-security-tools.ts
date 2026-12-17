import type { IO } from "functype"
import { Match } from "functype"
import { z } from "zod"

import type { DokployClient } from "../client/dokploy-client"
import { getDokployClient } from "../client/dokploy-client"
import type { ApiError } from "../client/errors"
import { formatApiError } from "../client/errors"
import type { RequestBody } from "../generated"
import { jsonSection, withArgs } from "./tool-utils"
import type { ToolServer } from "./types"

const ACTIONS = [
  "fail2banStatus",
  "configureFail2ban",
  "setFail2banEnabled",
  "banIp",
  "unbanIp",
  "sshSecurity",
  "updateSshSettings",
  "removeAuthorizedKey",
  "exposedPorts",
  "pendingUpdates",
  "activity",
  "disconnectSession",
] as const

const ROOT_LOGIN = ["yes", "prohibit-password", "no"] as const

type ServerSecurityArgs = {
  action: (typeof ACTIONS)[number]
  serverId?: string
  enabled?: boolean
  bantime?: number
  findtime?: number
  maxretry?: number
  ignoreip?: ReadonlyArray<string>
  ip?: string
  jail?: string
  passwordAuthentication?: boolean
  permitRootLogin?: (typeof ROOT_LOGIN)[number]
  maxAuthTries?: number
  fingerprint?: string
  terminal?: string
}

export function buildServerSecurityProgram(
  client: Pick<DokployClient, "get" | "post">,
  args: ServerSecurityArgs,
): IO<never, ApiError, string> {
  const read = (path: string, title: string, emptyHint: string) => () =>
    withArgs(args, ["serverId"], () =>
      client
        .get<unknown>(path, { serverId: args.serverId! })
        .map((body) => jsonSection(`${title} — server ${args.serverId}`, body, emptyHint)),
    )

  return Match(args.action)
    .case("fail2banStatus", read("serverSecurity.fail2banStatus", "fail2ban", "Dokploy returned no fail2ban status."))
    .case("sshSecurity", read("serverSecurity.sshSecurity", "SSH security", "Dokploy returned no SSH settings."))
    .case("exposedPorts", read("serverSecurity.exposedPorts", "Exposed ports", "No exposed ports found."))
    .case("pendingUpdates", read("serverSecurity.pendingUpdates", "Pending updates", "No pending updates."))
    .case("activity", read("serverSecurity.activity", "Server activity", "No activity returned."))
    .case("configureFail2ban", () =>
      withArgs(args, ["serverId", "bantime", "findtime", "maxretry", "ignoreip"], () =>
        client
          .post<unknown>("serverSecurity.configureFail2ban", {
            serverId: args.serverId!,
            bantime: args.bantime!,
            findtime: args.findtime!,
            maxretry: args.maxretry!,
            ignoreip: [...args.ignoreip!],
          } satisfies RequestBody<"serverSecurity-configureFail2ban">)
          .map(() => `fail2ban configured on server ${args.serverId}.`),
      ),
    )
    .case("setFail2banEnabled", () =>
      withArgs(args, ["serverId", "enabled"], () =>
        client
          .post<unknown>("serverSecurity.setFail2banEnabled", {
            serverId: args.serverId!,
            enabled: args.enabled!,
          } satisfies RequestBody<"serverSecurity-setFail2banEnabled">)
          .map(() => `fail2ban ${args.enabled ? "enabled" : "disabled"} on server ${args.serverId}.`),
      ),
    )
    .case("banIp", () =>
      withArgs(args, ["serverId", "ip"], () =>
        client
          .post<unknown>("serverSecurity.banIp", {
            serverId: args.serverId!,
            ip: args.ip!,
          } satisfies RequestBody<"serverSecurity-banIp">)
          .map(() => `${args.ip} banned on server ${args.serverId}.`),
      ),
    )
    .case("unbanIp", () =>
      withArgs(args, ["serverId", "jail", "ip"], () =>
        client
          .post<unknown>("serverSecurity.unbanIp", {
            serverId: args.serverId!,
            jail: args.jail!,
            ip: args.ip!,
          } satisfies RequestBody<"serverSecurity-unbanIp">)
          .map(() => `${args.ip} removed from jail ${args.jail} on server ${args.serverId}.`),
      ),
    )
    .case("updateSshSettings", () =>
      withArgs(args, ["serverId", "passwordAuthentication", "permitRootLogin", "maxAuthTries"], () =>
        client
          .post<unknown>("serverSecurity.updateSshSettings", {
            serverId: args.serverId!,
            passwordAuthentication: args.passwordAuthentication!,
            permitRootLogin: args.permitRootLogin!,
            maxAuthTries: args.maxAuthTries!,
          } satisfies RequestBody<"serverSecurity-updateSshSettings">)
          .map(() => `SSH settings updated on server ${args.serverId}.`),
      ),
    )
    .case("removeAuthorizedKey", () =>
      withArgs(args, ["serverId", "fingerprint"], () =>
        client
          .post<unknown>("serverSecurity.removeAuthorizedKey", {
            serverId: args.serverId!,
            fingerprint: args.fingerprint!,
          } satisfies RequestBody<"serverSecurity-removeAuthorizedKey">)
          .map(() => `Authorized key ${args.fingerprint} removed from server ${args.serverId}.`),
      ),
    )
    .case("disconnectSession", () =>
      withArgs(args, ["serverId", "terminal"], () =>
        client
          .post<unknown>("serverSecurity.disconnectSession", {
            serverId: args.serverId!,
            terminal: args.terminal!,
            ...(args.ip && { banIp: args.ip }),
          } satisfies RequestBody<"serverSecurity-disconnectSession">)
          .map(
            () =>
              `Session ${args.terminal} disconnected on server ${args.serverId}${args.ip ? `, and ${args.ip} banned` : ""}.`,
          ),
      ),
    )
    .exhaustive()
}

export function registerServerSecurityTools(server: ToolServer) {
  server.addTool({
    name: "dokploy_server_security",
    description:
      "Security of a remote server, over its SSH key (Dokploy v0.31+). Every action needs serverId. Read: fail2banStatus, sshSecurity (sshd settings and authorized keys), exposedPorts, pendingUpdates, activity (sessions and logins). fail2ban: setFail2banEnabled (enabled), configureFail2ban (bantime+findtime+maxretry+ignoreip — all four, replaces the config), banIp (ip), unbanIp (jail+ip). Run configureFail2ban first: it installs fail2ban when missing, and banIp needs it. SSH: updateSshSettings (passwordAuthentication+permitRootLogin+maxAuthTries — all three), removeAuthorizedKey (fingerprint), disconnectSession (terminal, ip? to ban it too). updateSshSettings, removeAuthorizedKey and banIp can lock you or Dokploy out of the server: run sshSecurity first, and never remove the key Dokploy connects with.",
    parameters: z.object({
      action: z.enum(ACTIONS),
      serverId: z.string().optional(),
      enabled: z.boolean().optional(),
      bantime: z.number().int().optional().describe("Seconds, 60-31536000, or -1 for a permanent ban"),
      findtime: z.number().int().min(60).max(86_400).optional().describe("Seconds"),
      maxretry: z.number().int().min(1).max(100).optional(),
      ignoreip: z.array(z.string()).max(50).optional().describe("IPs or CIDRs never banned; include your own"),
      ip: z.string().optional().describe("IPv4 or IPv6 address"),
      jail: z.string().optional().describe("fail2ban jail, e.g. sshd"),
      passwordAuthentication: z.boolean().optional(),
      permitRootLogin: z.enum(ROOT_LOGIN).optional(),
      maxAuthTries: z.number().int().min(1).max(10).optional(),
      fingerprint: z.string().optional().describe("SHA256:… from sshSecurity"),
      terminal: z.string().optional().describe("pts/0 or tty1, from activity"),
    }),
    execute: async (args) => {
      const either = await buildServerSecurityProgram(getDokployClient(), args).run()
      if (either.isRight()) return either.value
      // eslint-disable-next-line functype/prefer-either -- intentional boundary throw for SomaMCP error classification.
      throw new Error(formatApiError(either.value))
    },
  })
}
