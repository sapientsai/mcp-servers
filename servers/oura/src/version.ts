/**
 * The package version. It is read with a JSON import, which the bundler inlines at build time, so this
 * module needs no Node API and the Workers-safe `./tools` entry can use it.
 */
import packageJson from "../package.json" with { type: "json" }

export type Semver = `${number}.${number}.${number}`

export const VERSION = packageJson.version as Semver

/** Sent on every request to Oura. Cloudflare's fetch sends no User-Agent of its own. */
export const USER_AGENT = `oura-ring-mcp-server/${VERSION}`
