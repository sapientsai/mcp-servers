import type { SomaServerInstance, TransportConfig } from "somamcp"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const load = async (env: Record<string, string | undefined>) => {
  Object.entries({ HOST: undefined, ...env }).forEach(([name, value]) => vi.stubEnv(name, value))
  const { server } = await import("../src/server")
  const start = vi.spyOn(server, "start").mockResolvedValue(undefined)
  await import("../src/index")
  return { server, transport: start.mock.calls[0]?.[0] as TransportConfig }
}

const listTools = (server: SomaServerInstance, headers: Record<string, string> = {}) =>
  server.fetch(
    new Request("http://localhost:8080/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...headers,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    }),
  )

describe("who may call the server", () => {
  beforeEach(() => {
    vi.resetModules()
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    vi.spyOn(console, "warn").mockImplementation(() => undefined)
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it("requires the token over HTTP, on localhost and for no website by default", async () => {
    const { server, transport } = await load({ TRANSPORT: "httpStream", MCP_HTTP_TOKEN: "secret" })
    expect(transport).toMatchObject({ httpStream: { cors: false, host: "127.0.0.1" } })
    expect((await listTools(server)).status).toBe(401)
    expect((await listTools(server, { authorization: "Bearer wrong" })).status).toBe(403)
    expect((await listTools(server, { authorization: "Bearer secret" })).status).toBe(200)
  })

  it("prints a generated token when none is set", async () => {
    await load({ TRANSPORT: "httpStream", MCP_HTTP_TOKEN: "" })
    expect(vi.mocked(console.error).mock.calls.join("\n")).toMatch(/Generated a token.*[0-9a-f]{64}/)
  })

  it("says nothing about tokens on stdio", async () => {
    const { transport } = await load({ TRANSPORT: "stdio" })
    expect(transport).toEqual({ transportType: "stdio" })
    expect(console.error).not.toHaveBeenCalled()
  })
})
