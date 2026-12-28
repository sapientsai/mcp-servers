// The Workers-safe entry inside workerd, Cloudflare's runtime, with no nodejs_compat: a Node built-in
// or global anywhere on the path, dependencies included, fails here.
import { convertV4MiniflareOptions, Miniflare } from "miniflare"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"

import pkg from "../../package.json" with { type: "json" }
import { bundleWorker } from "./bundle"

type Seen = { readonly authorization: string | null; readonly url: string; readonly userAgent: string | null }

const upstream: Seen[] = []
let script = ""
let mf: Miniflare

beforeAll(async () => {
  script = await bundleWorker()
  // Miniflare 5 takes Wrangler-shaped options; the flat ones below go through its own converter.
  mf = new Miniflare(
    convertV4MiniflareOptions({
      compatibilityDate: "2026-07-01",
      compatibilityFlags: [],
      modules: true,
      // Every fetch the Worker makes lands here instead of api.ouraring.com. It answers with the token
      // it was sent, so a reply shows whose token fetched it.
      outboundService: (request) => {
        const authorization = request.headers.get("authorization")
        upstream.push({ authorization, url: request.url, userAgent: request.headers.get("user-agent") })
        return authorization === "Bearer refused"
          ? new Response("{}", { status: 401 })
          : new Response(JSON.stringify({ data: [{ for: authorization }], next_token: null }), {
              headers: { "content-type": "application/json" },
            })
      },
      script,
    }),
  )
  await mf.ready
}, 120_000)

beforeEach(() => {
  upstream.length = 0
})

afterAll(async () => {
  await mf?.dispose()
})

/** A JSON-RPC call, which a stateless server answers without an initialize. */
const rpc = async (method: string, params: Record<string, unknown>, token?: string) => {
  const response = await mf.dispatchFetch("http://worker/mcp", {
    body: JSON.stringify({ id: 1, jsonrpc: "2.0", method, params }),
    headers: {
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
      ...(token === undefined ? {} : { "x-oura-token": token }),
    },
    method: "POST",
  })
  const text = await response.text()
  const data = text.split("\n").find((line) => line.startsWith("data: "))
  return JSON.parse(data === undefined ? text : data.slice("data: ".length)) as {
    result?: {
      content?: Array<{ text: string }>
      isError?: boolean
      serverInfo?: { version?: string }
      tools?: Array<{ name: string }>
    }
  }
}

const readSleep = (token: string) =>
  rpc("tools/call", { arguments: { collection: "daily_sleep" }, name: "oura_data" }, token)

describe("the Oura tool in workerd (no nodejs_compat)", () => {
  it("bundles with no Node built-ins", () => {
    expect(script.length).toBeGreaterThan(0)
    expect(script).not.toMatch(/from\s*["']node:/)
  })

  it("reports the package version from ./tools", async () => {
    const reply = await rpc("initialize", {
      capabilities: {},
      clientInfo: { name: "test", version: "0" },
      protocolVersion: "2025-06-18",
    })
    expect(reply.result?.serverInfo?.version).toBe(pkg.version)
  })

  it("lists oura_data", async () => {
    const reply = await rpc("tools/list", {})
    expect(reply.result?.tools?.map(({ name }) => name)).toContain("oura_data")
  })

  it("reads with each caller's own token, and names itself to Oura", async () => {
    const [ana, ben] = await Promise.all([readSleep("ana"), readSleep("ben")])
    expect(ana.result?.content?.[0]?.text).toContain("Bearer ana")
    expect(ben.result?.content?.[0]?.text).toContain("Bearer ben")
    expect(upstream.map(({ authorization }) => authorization).toSorted()).toEqual(["Bearer ana", "Bearer ben"])
    upstream.forEach(({ url, userAgent }) => {
      expect(new URL(url).pathname).toBe("/v2/usercollection/daily_sleep")
      expect(userAgent).toBe(`oura-ring-mcp-server/${pkg.version}`)
    })
  })

  it("tells a caller whose token is refused what the host says to do, after one request", async () => {
    const reply = await readSleep("refused")
    expect(reply.result?.isError).toBe(true)
    expect(reply.result?.content?.[0]?.text).toContain("Send another X-Oura-Token.")
    expect(upstream).toHaveLength(1)
  })
})
