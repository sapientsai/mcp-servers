import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

type Config = { readonly authenticate?: (request: Request | undefined) => Promise<unknown> }

const { createServer, start } = vi.hoisted(() => {
  const start = vi.fn((_options: unknown) => Promise.resolve())
  return { start, createServer: vi.fn((_config: unknown) => ({ addTool: () => undefined, start })) }
})
vi.mock("somamcp/node", async (original) => ({
  ...(await original<typeof import("somamcp/node")>()),
  createServer,
}))

const startWith = async (env: Record<string, string>) => {
  Object.entries({ DOKPLOY_URL: "http://127.0.0.1:9", DOKPLOY_API_KEY: "test", ...env }).forEach(([name, value]) =>
    vi.stubEnv(name, value),
  )
  await import("../src/index")
  await vi.waitFor(() => expect(start).toHaveBeenCalled())
  return {
    config: createServer.mock.calls[0]?.[0] as Config,
    options: start.mock.calls[0]?.[0] as {
      transportType: string
      httpStream?: { cors?: unknown; host?: string }
    },
  }
}
const request = (headers: Record<string, string>) =>
  new Request("http://localhost:3000/mcp", { method: "POST", headers })

describe("who may call the server", () => {
  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    vi.spyOn(console, "error").mockImplementation(() => undefined)
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it.each(["httpStream", "http"])("requires the token with TRANSPORT_TYPE=%s, on localhost only", async (transport) => {
    vi.stubEnv("HOST", undefined)
    const { config, options } = await startWith({ TRANSPORT_TYPE: transport, MCP_HTTP_TOKEN: "secret" })
    expect(options.httpStream).toMatchObject({ cors: false, host: "127.0.0.1" })
    await expect(config.authenticate?.(request({}))).rejects.toMatchObject({ status: 401 })
    await expect(config.authenticate?.(request({ authorization: "Bearer secret" }))).resolves.toBeDefined()
  })

  it("adds no check on stdio", async () => {
    const { config, options } = await startWith({ TRANSPORT_TYPE: "stdio" })
    expect(options.transportType).toBe("stdio")
    expect(config.authenticate).toBeUndefined()
  })
})
