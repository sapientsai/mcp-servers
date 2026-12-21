import { IO } from "functype"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { registerServerTools } from "../src/tools/server-tools"
import { captureTool } from "./support/tool-harness"

const { getMock, postMock } = vi.hoisted(() => ({
  getMock: vi.fn(),
  postMock: vi.fn(),
}))

vi.mock("../src/client/dokploy-client", () => ({
  getDokployClient: () => ({ get: getMock, post: postMock }),
}))

type ServerArgs = {
  action: string
  serverId?: string
  name?: string
  ipAddress?: string
  port?: number
  username?: string
  sshKeyId?: string
  serverType?: string
  description?: string
  range?: string
}

const tool = captureTool<ServerArgs>(registerServerTools)

const GB = 1024 ** 3
const usage = { cpu: 6.21, memUsed: 4 * GB, netRx: 2048, netTx: 512, diskRead: 0, diskWrite: 0 }
const hostMetrics = {
  enabled: true,
  ip: null,
  info: null,
  points: [
    { ...usage, timestamp: Date.UTC(2026, 11, 19, 12), memTotal: 8 * GB, diskUsed: 50 * GB, diskTotal: 100 * GB },
  ],
}

beforeEach(() => {
  getMock.mockReset()
  postMock.mockReset()
  getMock.mockImplementation(() => IO.succeed(undefined))
  postMock.mockImplementation(() => IO.succeed(undefined))
})

describe("dokploy_server", () => {
  it("list calls server.all", async () => {
    getMock.mockReturnValueOnce(IO.succeed([]))
    await tool.execute({ action: "list" })
    expect(getMock).toHaveBeenCalledWith("server.all")
  })

  it("get calls server.one", async () => {
    getMock.mockReturnValueOnce(
      IO.succeed({
        serverId: "s1",
        name: "n",
        ipAddress: "1.1.1.1",
        port: 22,
        username: "u",
        sshKeyId: "k",
        serverType: "deploy",
      }),
    )
    await tool.execute({ action: "get", serverId: "s1" })
    expect(getMock).toHaveBeenCalledWith("server.one", { serverId: "s1" })
  })

  it("create posts server.create with all required fields", async () => {
    postMock.mockReturnValueOnce(
      IO.succeed({
        serverId: "s1",
        name: "edge",
        ipAddress: "1.2.3.4",
        port: 22,
        username: "root",
        sshKeyId: "k1",
        serverType: "deploy",
      }),
    )
    await tool.execute({
      action: "create",
      name: "edge",
      ipAddress: "1.2.3.4",
      port: 22,
      username: "root",
      sshKeyId: "k1",
      serverType: "deploy",
      description: "edge node",
    })
    expect(postMock).toHaveBeenCalledWith("server.create", {
      name: "edge",
      ipAddress: "1.2.3.4",
      port: 22,
      username: "root",
      sshKeyId: "k1",
      serverType: "deploy",
      description: "edge node",
    })
  })

  it("create says so when there is no description, which Dokploy requires", async () => {
    postMock.mockReturnValueOnce(IO.succeed({ serverId: "s1", name: "edge" }))
    const fields = {
      name: "edge",
      ipAddress: "1.2.3.4",
      port: 22,
      username: "root",
      sshKeyId: "k1",
      serverType: "deploy",
    }
    await tool.execute({ action: "create", ...fields })
    expect(postMock).toHaveBeenCalledWith("server.create", { ...fields, description: null })
  })

  it("remove posts server.remove", async () => {
    await tool.execute({ action: "remove", serverId: "s1" })
    expect(postMock).toHaveBeenCalledWith("server.remove", { serverId: "s1" })
  })

  it("count GETs server.count and returns total", async () => {
    getMock.mockReturnValueOnce(IO.succeed(3))
    const result = (await tool.execute({ action: "count" })) as string
    expect(getMock).toHaveBeenCalledWith("server.count")
    expect(result).toBe("Total servers: 3")
  })

  it("publicIp GETs server.publicIp", async () => {
    getMock.mockReturnValueOnce(IO.succeed("1.2.3.4"))
    const result = (await tool.execute({ action: "publicIp" })) as string
    expect(result).toBe("Public IP: 1.2.3.4")
  })

  it("getMetrics reads the Dokploy host for the last hour by default", async () => {
    getMock.mockReturnValueOnce(IO.succeed(hostMetrics))
    const out = (await tool.execute({ action: "getMetrics" })) as string
    expect(getMock).toHaveBeenCalledWith("server.getAgentMetrics", { range: "1h" })
    expect(out).toContain("# Metrics of the Dokploy host, last 1h")
    expect(out).toContain("| 2026-12-19 12:00 | 6.2% | 4.0 GB / 8.0 GB | 50.0 GB / 100.0 GB | 2.0 KB/s | 512 B/s |")
  })

  it("getMetrics takes a server and a range", async () => {
    getMock.mockReturnValueOnce(IO.succeed(hostMetrics))
    await tool.execute({ action: "getMetrics", serverId: "s1", range: "7d" })
    expect(getMock).toHaveBeenCalledWith("server.getAgentMetrics", { serverId: "s1", range: "7d" })
  })

  it("getMetrics tells a missing agent from one with no data yet", async () => {
    getMock.mockReturnValueOnce(IO.succeed({ enabled: false, points: [] }))
    expect(await tool.execute({ action: "getMetrics" })).toContain("isn't set up on the Dokploy host")
    getMock.mockReturnValueOnce(IO.succeed({ enabled: true, points: [] }))
    expect(await tool.execute({ action: "getMetrics" })).toContain("No metrics for the Dokploy host in the last 1h")
  })

  it("containerMetrics lists the latest usage per container", async () => {
    getMock.mockReturnValueOnce(
      IO.succeed({
        timestamp: Date.UTC(2026, 11, 19, 12),
        containers: [
          { ...usage, name: "web.1.x", image: "nginx", state: "running", health: "healthy", memLimit: 8 * GB },
        ],
      }),
    )
    const out = (await tool.execute({ action: "containerMetrics", serverId: "s1" })) as string
    expect(getMock).toHaveBeenCalledWith("server.getAgentLatestContainers", { serverId: "s1" })
    expect(out).toContain("| web.1.x | nginx | running (healthy) | 6.2% | 4.0 GB / 8.0 GB |")
  })

  it("containerMetrics leaves out an unknown memory limit", async () => {
    const container = { ...usage, name: "web", image: "nginx", state: "running", memLimit: 0 }
    getMock.mockReturnValueOnce(IO.succeed({ timestamp: Date.UTC(2026, 11, 19, 12), containers: [container] }))
    expect(await tool.execute({ action: "containerMetrics" })).toContain("| running | 6.2% | 4.0 GB | 2.0 KB/s |")
  })

  it("containerMetrics says when no container was running", async () => {
    getMock.mockReturnValueOnce(IO.succeed({ timestamp: Date.UTC(2026, 11, 19, 12), containers: [] }))
    expect(await tool.execute({ action: "containerMetrics" })).toContain(
      "No containers were running on the Dokploy host at 2026-12-19 12:00 UTC",
    )
  })

  it("containerMetrics says when nothing has been reported", async () => {
    getMock.mockReturnValueOnce(IO.succeed({ timestamp: null, containers: [] }))
    expect(await tool.execute({ action: "containerMetrics" })).toContain("No container metrics for the Dokploy host")
  })
})

describe("dokploy_server getServices", () => {
  it("GETs server.getServices and renders the result", async () => {
    getMock.mockReturnValueOnce(IO.succeed({ applications: [{ applicationId: "a1", name: "web" }] }))
    const out = (await tool.execute({ action: "getServices", serverId: "s1" })) as string
    expect(getMock).toHaveBeenCalledWith("server.getServices", { serverId: "s1" })
    expect(out).toContain("# Services on server s1")
    expect(out).toContain('"applicationId": "a1"')
  })

  it("requires serverId", async () => {
    await expect(tool.execute({ action: "getServices" })).rejects.toThrow(/getServices requires serverId/)
    expect(getMock).not.toHaveBeenCalled()
  })
})
