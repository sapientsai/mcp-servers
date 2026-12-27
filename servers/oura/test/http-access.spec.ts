import type { TransportConfig } from "somamcp"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

type Config = { readonly authenticate?: (request: Request | undefined) => Promise<unknown> }

const { createServer, start } = vi.hoisted(() => {
  const start = vi.fn((_transport: unknown) => Promise.resolve())
  return { start, createServer: vi.fn((_config: unknown) => ({ addTool: () => undefined, start })) }
})
vi.mock("somamcp/node", async (original) => ({
  ...(await original<typeof import("somamcp/node")>()),
  createServer,
}))

const startWith = async (env: Record<string, string>) => {
  Object.entries({ HOST: undefined, OURA_API_KEY: "test", ...env }).forEach(([name, value]) => vi.stubEnv(name, value))
  await import("../src/index")
  await vi.waitFor(() => expect(start).toHaveBeenCalled())
  return {
    config: createServer.mock.calls[0]?.[0] as Config,
    transport: start.mock.calls[0]?.[0] as TransportConfig,
  }
}

const request = (headers: Record<string, string> = {}) =>
  new Request("http://localhost:3000/mcp", { method: "POST", headers })

describe("who may call the server", () => {
  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    vi.spyOn(process.stderr, "write").mockImplementation(() => true)
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it("requires the token over HTTP, on localhost and for no website by default", async () => {
    const { config, transport } = await startWith({ TRANSPORT_TYPE: "httpStream", MCP_HTTP_TOKEN: "secret" })
    expect(transport).toMatchObject({ httpStream: { cors: false, host: "127.0.0.1" } })
    await expect(config.authenticate?.(request())).rejects.toMatchObject({ status: 401 })
    await expect(config.authenticate?.(request({ authorization: "Bearer secret" }))).resolves.toBeDefined()
  })

  it("asks for nothing on stdio", async () => {
    const { config, transport } = await startWith({ TRANSPORT_TYPE: "stdio" })
    expect(transport).toEqual({ transportType: "stdio" })
    await expect(config.authenticate?.(undefined)).resolves.toBeDefined()
  })
})
