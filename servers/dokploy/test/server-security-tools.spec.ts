import { HttpErrors, IO } from "functype"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { registerServerSecurityTools } from "../src/tools/server-security-tools"
import { captureTool } from "./support/tool-harness"

const { getMock, postMock } = vi.hoisted(() => ({
  getMock: vi.fn(),
  postMock: vi.fn(),
}))

vi.mock("../src/client/dokploy-client", () => ({
  getDokployClient: () => ({ get: getMock, post: postMock }),
}))

type Args = { action: string } & Record<string, unknown>

const tool = captureTool<Args>(registerServerSecurityTools)
const FINGERPRINT = `SHA256:${"a".repeat(43)}`

beforeEach(() => {
  getMock.mockReset()
  postMock.mockReset()
  getMock.mockImplementation(() => IO.succeed(undefined))
  postMock.mockImplementation(() => IO.succeed(undefined))
})

describe("dokploy_server_security reads", () => {
  it.each(["fail2banStatus", "sshSecurity", "exposedPorts", "pendingUpdates", "activity"])(
    "%s reads that endpoint for the server",
    async (action) => {
      getMock.mockReturnValueOnce(IO.succeed({ installed: true }))
      const out = await tool.execute({ action, serverId: "s1" })
      expect(getMock).toHaveBeenCalledWith(`serverSecurity.${action}`, { serverId: "s1" })
      expect(out).toContain('"installed": true')
    },
  )
})

describe("dokploy_server_security writes", () => {
  it.each([
    ["configureFail2ban", { bantime: -1, findtime: 600, maxretry: 5, ignoreip: ["203.0.113.0/24"] }],
    ["setFail2banEnabled", { enabled: false }],
    ["banIp", { ip: "203.0.113.7" }],
    ["unbanIp", { jail: "sshd", ip: "2001:db8::1" }],
    ["updateSshSettings", { passwordAuthentication: false, permitRootLogin: "prohibit-password", maxAuthTries: 3 }],
    ["removeAuthorizedKey", { fingerprint: FINGERPRINT }],
    ["disconnectSession", { terminal: "pts/0" }],
  ])("%s posts exactly its own fields", async (action, fields) => {
    await tool.execute({ action, serverId: "s1", ...fields })
    expect(postMock).toHaveBeenCalledWith(`serverSecurity.${action}`, { serverId: "s1", ...fields })
  })

  it("disconnectSession sends ip as banIp", async () => {
    await tool.execute({ action: "disconnectSession", serverId: "s1", terminal: "pts/0", ip: "203.0.113.7" })
    expect(postMock).toHaveBeenCalledWith("serverSecurity.disconnectSession", {
      serverId: "s1",
      terminal: "pts/0",
      banIp: "203.0.113.7",
    })
  })

  it("allows an empty ignoreip list", async () => {
    const fields = { bantime: 600, findtime: 600, maxretry: 5, ignoreip: [] }
    await tool.execute({ action: "configureFail2ban", serverId: "s1", ...fields })
    expect(postMock).toHaveBeenCalledWith("serverSecurity.configureFail2ban", { serverId: "s1", ...fields })
  })

  it("updateSshSettings names what is missing and writes nothing, since Dokploy replaces all three", async () => {
    await expect(
      tool.execute({ action: "updateSshSettings", serverId: "s1", passwordAuthentication: false }),
    ).rejects.toThrow("updateSshSettings requires permitRootLogin, maxAuthTries")
    expect(postMock).not.toHaveBeenCalled()
  })

  it("reports a Dokploy failure instead of success", async () => {
    postMock.mockReturnValueOnce(
      IO.fail(HttpErrors.httpStatusError("serverSecurity.banIp", "POST", 400, "Bad Request", "fail2ban not installed")),
    )
    await expect(tool.execute({ action: "banIp", serverId: "s1", ip: "203.0.113.7" })).rejects.toThrow(
      /fail2ban not installed/,
    )
  })
})
