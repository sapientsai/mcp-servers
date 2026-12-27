import { Option, Try } from "functype"
import { expandPath } from "functype-os"

import type { ApiStatus, LogLevel, TransportType } from "./types"

type GcpCredentials = {
  client_email: string
  private_key: string
}

type AppConfig = {
  usptoApiKey: string | undefined
  epoConsumerKey: string | undefined
  epoConsumerSecret: string | undefined
  googleApplicationCredentials: string | undefined
  googleCredentialsJson: GcpCredentials | undefined
  googleCloudProject: string | undefined
  transport: TransportType
  host: string
  port: number
  logLevel: LogLevel
  requestTimeout: number
  maxRetries: number
  retryMinWait: number
  retryMaxWait: number
  resourceDir: string
  resourceTtlSeconds: number
  publicBaseUrl: string
}

/** An env var's value. A blank one counts as unset. */
const envOption = (key: string): Option<string> => Option(process.env[key]).filter((value) => value !== "")

const envPath = (key: string): Option<string> => envOption(key).map((value) => expandPath(value).getOrElse(() => value))

const envJson = (key: string): Option<GcpCredentials> =>
  envOption(key).flatMap((value) => Try(() => JSON.parse(value) as GcpCredentials).toOption())

const envOrDefault = (key: string, defaultValue: string): string => process.env[key] ?? defaultValue

const envIntOrDefault = (key: string, defaultValue: number): number => {
  const value = process.env[key]
  if (value === undefined || value === "") return defaultValue
  const parsed = parseInt(value, 10)
  return isNaN(parsed) ? defaultValue : parsed
}

/** Loopback unless the operator says otherwise; the Docker image sets 0.0.0.0. */
const resolveHost = (): string => envOption("HOST").getOrElse(() => "127.0.0.1")

/**
 * The origin `odp-download-document` builds its URLs on, under httpStream.
 *
 * This used to default to a specific deployment's hostname, which is wrong in two directions: a
 * self-hoster who never set it got download links pointing at someone else's server — well-formed
 * and permanently 404 — and that host travelled inside a published npm package. Falling back to
 * the address this process actually listens on is at least true of the machine serving the file.
 *
 * Anything behind a reverse proxy or a public hostname must still set PUBLIC_BASE_URL explicitly:
 * a process cannot know the name it is reached by. `index.ts` warns when this fallback is used.
 */
const resolvePublicBaseUrl = (): string =>
  envOption("PUBLIC_BASE_URL").fold(
    () => {
      // An env var set to the empty string is not nullish, so `??` would happily yield `http://:3000`.
      // Deployment tooling sets blanks routinely — .mcp.json did exactly that for the EPO keys.
      const host = resolveHost()
      // 0.0.0.0 means "every interface" when binding, but is not an address you can fetch.
      const reachable = host === "0.0.0.0" || host === "::" ? "127.0.0.1" : host
      return `http://${reachable}:${envIntOrDefault("PORT", 8080)}`
    },
    (configured) => configured.replace(/\/+$/, ""),
  )

const parseTransport = (value: string): TransportType => {
  if (value === "httpStream") return "httpStream"
  return "stdio"
}

const parseLogLevel = (value: string): LogLevel => {
  const upper = value.toUpperCase()
  if (upper === "DEBUG" || upper === "INFO" || upper === "WARN" || upper === "ERROR") {
    return upper
  }
  return "INFO"
}

export const loadConfig = (): AppConfig => ({
  usptoApiKey: envOption("USPTO_API_KEY").orUndefined(),
  epoConsumerKey: envOption("EPO_CONSUMER_KEY").orUndefined(),
  epoConsumerSecret: envOption("EPO_CONSUMER_SECRET").orUndefined(),
  googleApplicationCredentials: envPath("GOOGLE_APPLICATION_CREDENTIALS").orUndefined(),
  googleCredentialsJson: envJson("GOOGLE_CREDENTIALS_JSON").orUndefined(),
  googleCloudProject: envOption("GOOGLE_CLOUD_PROJECT").orUndefined(),
  transport: parseTransport(envOrDefault("TRANSPORT", "stdio")),
  host: resolveHost(),
  port: envIntOrDefault("PORT", 8080),
  logLevel: parseLogLevel(envOrDefault("LOG_LEVEL", "INFO")),
  requestTimeout: envIntOrDefault("REQUEST_TIMEOUT", 30000),
  maxRetries: envIntOrDefault("MAX_RETRIES", 3),
  retryMinWait: envIntOrDefault("RETRY_MIN_WAIT", 2000),
  retryMaxWait: envIntOrDefault("RETRY_MAX_WAIT", 10000),
  resourceDir: envOrDefault("RESOURCE_DIR", "/tmp/odp-cache"),
  resourceTtlSeconds: envIntOrDefault("RESOURCE_TTL_SECONDS", 600),
  publicBaseUrl: resolvePublicBaseUrl(),
})

export const getAvailableSources = (cfg: AppConfig): readonly ApiStatus[] => [
  {
    name: "USPTO ODP",
    configured: cfg.usptoApiKey !== undefined,
    healthy: false,
  },
  {
    name: "EPO OPS",
    configured: cfg.epoConsumerKey !== undefined && cfg.epoConsumerSecret !== undefined,
    healthy: false,
  },
  {
    name: "Google BigQuery",
    configured:
      (cfg.googleApplicationCredentials !== undefined || cfg.googleCredentialsJson !== undefined) &&
      cfg.googleCloudProject !== undefined,
    healthy: false,
  },
]

export const config = loadConfig()
