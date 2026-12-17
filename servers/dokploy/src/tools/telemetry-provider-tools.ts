import type { IO } from "functype"
import { Match } from "functype"
import { z } from "zod"

import type { DokployClient } from "../client/dokploy-client"
import { getDokployClient } from "../client/dokploy-client"
import type { ApiError } from "../client/errors"
import { formatApiError } from "../client/errors"
import type { RequestBody } from "../generated"
import { jsonSection, pickDefined, withArgs } from "./tool-utils"
import type { ToolServer } from "./types"

const ACTIONS = [
  "list",
  "get",
  "availableTypes",
  "create",
  "update",
  "remove",
  "testConnection",
  "serverStatus",
  "deployOnServer",
  "removeOnServer",
] as const

const PROVIDER_TYPES = [
  "loki",
  "datadog",
  "betterstack",
  "elasticsearch",
  "splunk_hec",
  "aws_cloudwatch",
  "prometheus_remote_write",
  "new_relic",
  "influxdb",
] as const

const SIGNALS = ["logs", "metrics"] as const

const FIELDS = ["name", "providerType", "signals", "endpoint", "apiKey", "apiSecret", "extraConfig", "enabled"] as const

type TelemetryArgs = {
  action: (typeof ACTIONS)[number]
  telemetryProviderId?: string
  name?: string
  providerType?: (typeof PROVIDER_TYPES)[number]
  signals?: ReadonlyArray<(typeof SIGNALS)[number]>
  endpoint?: string
  apiKey?: string
  apiSecret?: string
  extraConfig?: Record<string, unknown>
  enabled?: boolean
  serverId?: string
  providerIds?: ReadonlyArray<string>
}

const record = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {}

/**
 * Dokploy leaves the endpoint, key and secret out of these responses, but
 * extraConfig is free-form and comes back whole, so only its key names are shown.
 */
function summarizeProvider(provider: unknown): string {
  const p = record(provider)
  const signals = Array.isArray(p.signals) ? p.signals.join(", ") : "?"
  const extra = Object.keys(record(p.extraConfig))
  const extraNote = extra.length > 0 ? `, extraConfig keys: ${extra.join(", ")}` : ""
  return `- ${String(p.name ?? "?")} (${String(p.telemetryProviderId ?? "?")}) — ${String(p.providerType ?? "unknown")}, ${signals}, ${p.enabled === false ? "disabled" : "enabled"}${extraNote}`
}

const summarizeList = (providers: unknown): string =>
  Array.isArray(providers) && providers.length > 0
    ? `# Telemetry Providers (${providers.length})\n\n${providers.map(summarizeProvider).join("\n")}\n\nCredentials not echoed.`
    : "No telemetry providers configured."

/** An update or remove re-applies the agent on servers that use the provider, and reports a failure as a warning. */
const withWarning = (message: string, body: unknown): string => {
  const { warning } = record(body)
  return typeof warning === "string" && warning !== "" ? `${message}\n\nWarning from Dokploy: ${warning}` : message
}

const testBody = (args: TelemetryArgs): Record<string, unknown> =>
  args.telemetryProviderId
    ? pickDefined(args, ["telemetryProviderId", "signals"])
    : pickDefined(
        args,
        FIELDS.filter((field) => field !== "enabled"),
      )

const where = (args: TelemetryArgs): string => (args.serverId ? `server ${args.serverId}` : "the Dokploy host")

export function buildTelemetryProviderProgram(
  client: Pick<DokployClient, "get" | "post">,
  args: TelemetryArgs,
): IO<never, ApiError, string> {
  return Match(args.action)
    .case("list", () => client.get<unknown>("telemetryProvider.all").map(summarizeList))
    .case("get", () =>
      withArgs(args, ["telemetryProviderId"], () =>
        client
          .get<unknown>("telemetryProvider.one", { telemetryProviderId: args.telemetryProviderId! })
          .map((provider) => `# Telemetry Provider\n\n${summarizeProvider(provider)}\n\nCredentials not echoed.`),
      ),
    )
    .case("availableTypes", () =>
      client
        .get<unknown>("telemetryProvider.availableTypes")
        .map((types) => jsonSection("Telemetry Provider Types", types, "Dokploy returned no provider types.")),
    )
    .case("create", () =>
      withArgs(args, ["name", "providerType", "signals"], () =>
        client
          .post<unknown>("telemetryProvider.create", pickDefined(args, FIELDS))
          .map(
            (provider) => `# Telemetry Provider Created\n\n${summarizeProvider(provider)}\n\nCredentials not echoed.`,
          ),
      ),
    )
    .case("update", () =>
      withArgs(args, ["telemetryProviderId"], () =>
        client
          .post<unknown>("telemetryProvider.update", pickDefined(args, ["telemetryProviderId", ...FIELDS]))
          .map((body) => withWarning(`Telemetry provider ${args.telemetryProviderId} updated.`, body)),
      ),
    )
    .case("remove", () =>
      withArgs(args, ["telemetryProviderId"], () =>
        client
          .post<unknown>("telemetryProvider.remove", {
            telemetryProviderId: args.telemetryProviderId!,
          } satisfies RequestBody<"telemetryProvider-remove">)
          .map((body) => withWarning(`Telemetry provider ${args.telemetryProviderId} removed.`, body)),
      ),
    )
    .case("testConnection", () =>
      withArgs(args, args.telemetryProviderId ? [] : ["providerType", "signals"], () =>
        client
          .post<unknown>(
            args.telemetryProviderId ? "telemetryProvider.testConnectionById" : "telemetryProvider.testConnection",
            testBody(args),
          )
          .map((result) => jsonSection("Connection Test", result, "Dokploy returned no test result.")),
      ),
    )
    .case("serverStatus", () =>
      client
        .get<unknown>("telemetryProvider.serverStatus")
        .map((targets) => jsonSection("Telemetry Agent by Server", targets, "No servers to ship telemetry from.")),
    )
    .case("deployOnServer", () =>
      withArgs(args, ["providerIds"], () =>
        client
          .post<unknown>("telemetryProvider.deployOnServer", {
            providerIds: [...args.providerIds!],
            ...(args.serverId && { serverId: args.serverId }),
          } satisfies RequestBody<"telemetryProvider-deployOnServer">)
          .map(() => `Telemetry agent on ${where(args)} now ships to: ${args.providerIds!.join(", ")}.`),
      ),
    )
    .case("removeOnServer", () =>
      client
        .post<unknown>("telemetryProvider.removeOnServer", args.serverId ? { serverId: args.serverId } : {})
        .map(() => `Telemetry agent removed from ${where(args)}.`),
    )
    .exhaustive()
}

export function registerTelemetryProviderTools(server: ToolServer) {
  server.addTool({
    name: "dokploy_telemetry_provider",
    description:
      "Ship container logs and metrics to an outside service (Dokploy v0.31+). list. get: telemetryProviderId. availableTypes: each type's credential fields and supported signals — run it before create. create: name+providerType+signals, plus the endpoint/apiKey/apiSecret/extraConfig that type needs, enabled?. update: telemetryProviderId + only the fields to change. remove: telemetryProviderId. testConnection: telemetryProviderId for a saved provider, or providerType+signals+credentials to check before saving. serverStatus: which providers each server ships to. deployOnServer: providerIds, serverId? (omit for the Dokploy host) — REPLACES that server's whole selection. removeOnServer: serverId?. Credentials are never echoed.",
    parameters: z.object({
      action: z.enum(ACTIONS),
      telemetryProviderId: z.string().optional(),
      name: z.string().optional(),
      providerType: z.enum(PROVIDER_TYPES).optional(),
      signals: z.array(z.enum(SIGNALS)).min(1).optional(),
      endpoint: z.string().optional(),
      apiKey: z.string().optional(),
      apiSecret: z.string().optional(),
      extraConfig: z.record(z.string(), z.unknown()).optional().describe("Type-specific settings, see availableTypes"),
      enabled: z.boolean().optional(),
      serverId: z.string().optional(),
      providerIds: z.array(z.string()).min(1).optional().describe("deployOnServer: telemetryProviderIds"),
    }),
    execute: async (args) => {
      const either = await buildTelemetryProviderProgram(getDokployClient(), args).run()
      if (either.isRight()) return either.value
      // eslint-disable-next-line functype/prefer-either -- intentional boundary throw for SomaMCP error classification.
      throw new Error(formatApiError(either.value))
    },
  })
}
