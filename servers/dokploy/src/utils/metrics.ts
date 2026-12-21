import type { Wire } from "functype"

/** The ranges Dokploy's monitoring agent keeps data for (v0.31.13+). */
export const METRIC_RANGES = ["1h", "12h", "24h", "7d", "30d"] as const
export type MetricRange = (typeof METRIC_RANGES)[number]
export const DEFAULT_RANGE: MetricRange = "1h"

type Usage = {
  timestamp: number
  cpu: number
  memUsed: number
  netRx: number
  netTx: number
  diskRead: number
  diskWrite: number
}

/** server.getAgentMetrics. It also returns `docker`, a series per container, which containerMetrics covers in less text. */
export type HostMetrics = Wire<{
  enabled: boolean
  ip?: string | null
  info?: { hostname: string; os: string; kernel: string; arch: string; cpuModel: string; cpuCores: number } | null
  points: ReadonlyArray<Usage & { memTotal: number; diskUsed: number; diskTotal: number }>
}>

/** server.getAgentContainerMetrics: one service's containers, added together. */
export type ServiceMetrics = Wire<{
  enabled: boolean
  points: ReadonlyArray<Usage & { memLimit: number; replicas: number }>
}>

/** server.getAgentLatestContainers */
export type LatestContainers = Wire<{
  timestamp: number | null
  containers: ReadonlyArray<
    Omit<Usage, "timestamp"> & {
      name: string
      image: string
      state: string
      health?: string
      memLimit: number
    }
  >
}>

const UNITS = ["B", "KB", "MB", "GB", "TB"] as const

export function formatBytes(bytes: number): string {
  const step = bytes < 1024 ? 0 : Math.min(Math.floor(Math.log2(bytes) / 10), UNITS.length - 1)
  return `${(bytes / 1024 ** step).toFixed(step === 0 ? 0 : 1)} ${UNITS[step]}`
}

const percent = (value: number): string => `${value.toFixed(1)}%`
const rate = (bytes: number): string => `${formatBytes(bytes)}/s`
const time = (timestamp: number): string => new Date(timestamp).toISOString().slice(0, 16).replace("T", " ")

const table = (headers: ReadonlyArray<string>, rows: ReadonlyArray<ReadonlyArray<string>>): string =>
  [headers, headers.map(() => "---"), ...rows].map((cells) => `| ${cells.join(" | ")} |`).join("\n")

const traffic = (p: Omit<Usage, "timestamp">): ReadonlyArray<string> => [
  rate(p.netRx),
  rate(p.netTx),
  rate(p.diskRead),
  rate(p.diskWrite),
]
const TRAFFIC_HEADERS = ["Net in", "Net out", "Disk read", "Disk write"] as const

const noAgent = (where: string): string =>
  `Dokploy's monitoring agent isn't set up on ${where}, so there are no metrics. Set it up in Dokploy's UI, under Monitoring.`

const NEW_AGENT = "A new agent needs a few minutes, and longer for the longer ranges."

/** Dokploy reports a limit of 0 when it doesn't know one. */
const memory = (used: number, limit: number): string =>
  limit > 0 ? `${formatBytes(used)} / ${formatBytes(limit)}` : formatBytes(used)

export function formatHostMetrics(data: HostMetrics, where: string, range: MetricRange): string {
  if (data.points.length === 0)
    return data.enabled ? `No metrics for ${where} in the last ${range}. ${NEW_AGENT}` : noAgent(where)
  const { info } = data
  const about = info
    ? `${info.hostname}: ${info.os}, kernel ${info.kernel} (${info.arch}), ${info.cpuModel}, ${info.cpuCores} cores\n\n`
    : ""
  const rows = data.points.map((p) => [
    time(p.timestamp),
    percent(p.cpu),
    `${formatBytes(p.memUsed)} / ${formatBytes(p.memTotal)}`,
    `${formatBytes(p.diskUsed)} / ${formatBytes(p.diskTotal)}`,
    ...traffic(p),
  ])
  return `# Metrics of ${where}, last ${range}\n\n${about}${table(["Time (UTC)", "CPU", "Memory", "Disk", ...TRAFFIC_HEADERS], rows)}`
}

export function formatServiceMetrics(data: ServiceMetrics, appName: string, range: MetricRange): string {
  if (data.points.length === 0)
    return data.enabled
      ? `No metrics for ${appName} in the last ${range}. It may not have been running. ${NEW_AGENT}`
      : noAgent(`the server ${appName} runs on`)
  const rows = data.points.map((p) => [
    time(p.timestamp),
    String(p.replicas),
    percent(p.cpu),
    memory(p.memUsed, p.memLimit),
    ...traffic(p),
  ])
  return `# Monitoring: ${appName}, last ${range}\n\nAll replicas added together. CPU is per core, so it can pass 100%.\n\n${table(["Time (UTC)", "Replicas", "CPU", "Memory", ...TRAFFIC_HEADERS], rows)}`
}

export function formatLatestContainers(data: LatestContainers, where: string): string {
  if (data.timestamp === null)
    return `No container metrics for ${where}. Dokploy's monitoring agent isn't set up there, or hasn't reported yet. Set it up in Dokploy's UI, under Monitoring.`
  if (data.containers.length === 0) return `No containers were running on ${where} at ${time(data.timestamp)} UTC.`
  const rows = data.containers.map((c) => [
    c.name,
    c.image,
    c.health ? `${c.state} (${c.health})` : c.state,
    percent(c.cpu),
    memory(c.memUsed, c.memLimit),
    ...traffic(c),
  ])
  return `# Containers on ${where} at ${time(data.timestamp)} UTC (${data.containers.length})\n\nBusiest CPU first. CPU is per core, so it can pass 100%.\n\n${table(["Container", "Image", "State", "CPU", "Memory", ...TRAFFIC_HEADERS], rows)}`
}
