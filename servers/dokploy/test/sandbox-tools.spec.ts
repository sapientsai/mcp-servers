import { IO } from "functype"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { registerSandboxTools } from "../src/tools/sandbox-tools"
import { captureTool } from "./support/tool-harness"

const { getMock, postMock } = vi.hoisted(() => ({
  getMock: vi.fn(),
  postMock: vi.fn(),
}))

vi.mock("../src/client/dokploy-client", () => ({
  getDokployClient: () => ({ get: getMock, post: postMock }),
}))

type Args = { action: string } & Record<string, unknown>

const tool = captureTool<Args>(registerSandboxTools)

beforeEach(() => {
  getMock.mockReset()
  postMock.mockReset()
  getMock.mockImplementation(() => IO.succeed(undefined))
  postMock.mockImplementation(() => IO.succeed(undefined))
})

describe("dokploy_sandbox lifecycle", () => {
  it("create posts the template and limits, and never echoes envVars", async () => {
    postMock.mockReturnValueOnce(IO.succeed({ sandboxId: "sb1", status: "running" }))
    const fields = { template: "python", memoryMb: 1024, networkMode: "internet", envVars: "TOKEN=secret" }
    const out = await tool.execute({ action: "create", ...fields })
    expect(postMock).toHaveBeenCalledWith("sandbox.create", fields)
    expect(out).toContain("sb1")
    expect(out).not.toContain("secret")
  })

  it("create needs a template or an image", async () => {
    await expect(tool.execute({ action: "create", name: "n" })).rejects.toThrow("create requires template or image")
    expect(postMock).not.toHaveBeenCalled()
  })

  it("list narrows to a server only when asked", async () => {
    await tool.execute({ action: "list" })
    expect(getMock).toHaveBeenLastCalledWith("sandbox.list", undefined)
    await tool.execute({ action: "list", serverId: "s1" })
    expect(getMock).toHaveBeenLastCalledWith("sandbox.list", { serverId: "s1" })
  })

  it.each(["kill", "remove"])("%s posts the sandbox id", async (action) => {
    await tool.execute({ action, sandboxId: "sb1" })
    expect(postMock).toHaveBeenCalledWith(`sandbox.${action}`, { sandboxId: "sb1" })
  })

  it("setTimeout posts timeoutMs", async () => {
    await tool.execute({ action: "setTimeout", sandboxId: "sb1", timeoutMs: 60_000 })
    expect(postMock).toHaveBeenCalledWith("sandbox.setTimeout", { sandboxId: "sb1", timeoutMs: 60_000 })
  })
})

describe("dokploy_sandbox exec", () => {
  it("returns exit code, stdout and stderr", async () => {
    postMock.mockReturnValueOnce(
      IO.succeed({ stdout: "out", stderr: "err", exitCode: 2, timedOut: false, truncated: false }),
    )
    const out = await tool.execute({ action: "exec", sandboxId: "sb1", cmd: "false", env: { A: "1" } })
    expect(postMock).toHaveBeenCalledWith("sandbox.exec", { sandboxId: "sb1", cmd: "false", env: { A: "1" } })
    expect(out).toBe("Exit code: 2\n\n--- stdout ---\nout\n\n--- stderr ---\nerr")
  })

  it("says when the command timed out or lost output", async () => {
    postMock.mockReturnValueOnce(
      IO.succeed({ stdout: "", stderr: "", exitCode: null, timedOut: true, truncated: true }),
    )
    expect(await tool.execute({ action: "exec", sandboxId: "sb1", cmd: "sleep 99" })).toBe(
      "Exit code: none (timed out) (output truncated by Dokploy)",
    )
  })
})

describe("dokploy_sandbox files", () => {
  it("writeFile accepts an empty file but not a missing one", async () => {
    await tool.execute({ action: "writeFile", sandboxId: "sb1", path: "/a", content: "" })
    expect(postMock).toHaveBeenCalledWith("sandbox.writeFile", { sandboxId: "sb1", path: "/a", content: "" })
    await expect(tool.execute({ action: "writeFile", sandboxId: "sb1", path: "/a" })).rejects.toThrow(
      "writeFile requires content",
    )
  })

  it("readFile returns the content, cut at 100k chars", async () => {
    getMock.mockReturnValueOnce(IO.succeed({ path: "/a", size: 100_001, content: "x".repeat(100_001) }))
    const out = (await tool.execute({ action: "readFile", sandboxId: "sb1", path: "/a" })) as string
    expect(getMock).toHaveBeenCalledWith("sandbox.readFile", { sandboxId: "sb1", path: "/a" })
    expect(out).toContain("[truncated: 100001 chars, showing the first 100000]")
  })

  it("listFiles leaves path out when it is not given", async () => {
    await tool.execute({ action: "listFiles", sandboxId: "sb1" })
    expect(getMock).toHaveBeenCalledWith("sandbox.listFiles", { sandboxId: "sb1" })
  })
})
