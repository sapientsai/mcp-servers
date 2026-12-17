import { IO } from "functype"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { registerTelemetryProviderTools } from "../src/tools/telemetry-provider-tools"
import { captureTool } from "./support/tool-harness"

const { getMock, postMock } = vi.hoisted(() => ({
  getMock: vi.fn(),
  postMock: vi.fn(),
}))

vi.mock("../src/client/dokploy-client", () => ({
  getDokployClient: () => ({ get: getMock, post: postMock }),
}))

type Args = { action: string } & Record<string, unknown>

const tool = captureTool<Args>(registerTelemetryProviderTools)
const SAVED = {
  telemetryProviderId: "t1",
  name: "prod-loki",
  providerType: "loki",
  signals: ["logs"],
  enabled: true,
  endpoint: "https://user:LEAKED@loki.example.com",
  apiKey: "LEAKED",
  extraConfig: { tenant: "LEAKED" },
}

beforeEach(() => {
  getMock.mockReset()
  postMock.mockReset()
  getMock.mockImplementation(() => IO.succeed(undefined))
  postMock.mockImplementation(() => IO.succeed(undefined))
})

describe("dokploy_telemetry_provider never echoes credentials", () => {
  it.each([
    ["list", {}, "get", [SAVED]],
    ["get", { telemetryProviderId: "t1" }, "get", SAVED],
    ["create", { name: "prod-loki", providerType: "loki", signals: ["logs"], apiKey: "LEAKED" }, "post", SAVED],
    ["update", { telemetryProviderId: "t1", apiKey: "LEAKED" }, "post", SAVED],
    ["remove", { telemetryProviderId: "t1" }, "post", SAVED],
  ])("%s", async (action, args, method, response) => {
    ;(method === "get" ? getMock : postMock).mockReturnValueOnce(IO.succeed(response))
    const out = (await tool.execute({ action, ...args })) as string
    expect(out).toMatch(/prod-loki|t1/)
    expect(out).not.toContain("LEAKED")
  })

  it("names extraConfig keys without their values", async () => {
    getMock.mockReturnValueOnce(IO.succeed(SAVED))
    expect(await tool.execute({ action: "get", telemetryProviderId: "t1" })).toContain("extraConfig keys: tenant")
  })
})

describe("dokploy_telemetry_provider requests", () => {
  it("create posts only what was passed", async () => {
    const fields = { name: "n", providerType: "datadog", signals: ["logs", "metrics"], apiKey: "k", enabled: false }
    await tool.execute({ action: "create", ...fields })
    expect(postMock).toHaveBeenCalledWith("telemetryProvider.create", fields)
  })

  it("update sends only the changed fields, so stored credentials stay", async () => {
    await tool.execute({ action: "update", telemetryProviderId: "t1", enabled: false })
    expect(postMock).toHaveBeenCalledWith("telemetryProvider.update", { telemetryProviderId: "t1", enabled: false })
  })

  it.each(["update", "remove"])("%s passes on Dokploy's warning about a server it could not update", async (action) => {
    postMock.mockReturnValueOnce(IO.succeed({ warning: "web-1 is unreachable" }))
    expect(await tool.execute({ action, telemetryProviderId: "t1" })).toContain("web-1 is unreachable")
  })

  it("testConnection uses the saved provider when given its id, and the passed credentials otherwise", async () => {
    await tool.execute({ action: "testConnection", telemetryProviderId: "t1" })
    expect(postMock).toHaveBeenLastCalledWith("telemetryProvider.testConnectionById", { telemetryProviderId: "t1" })
    await tool.execute({
      action: "testConnection",
      providerType: "loki",
      signals: ["logs"],
      endpoint: "https://l.test",
    })
    expect(postMock).toHaveBeenLastCalledWith("telemetryProvider.testConnection", {
      providerType: "loki",
      signals: ["logs"],
      endpoint: "https://l.test",
    })
  })

  it("deployOnServer and removeOnServer target the Dokploy host without a serverId", async () => {
    expect(await tool.execute({ action: "deployOnServer", providerIds: ["t1"] })).toContain("the Dokploy host")
    expect(postMock).toHaveBeenLastCalledWith("telemetryProvider.deployOnServer", { providerIds: ["t1"] })
    await tool.execute({ action: "removeOnServer", serverId: "s1" })
    expect(postMock).toHaveBeenLastCalledWith("telemetryProvider.removeOnServer", { serverId: "s1" })
  })
})
