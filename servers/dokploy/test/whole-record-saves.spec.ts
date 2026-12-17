import { HttpErrors, IO } from "functype"
import { beforeEach, describe, expect, it, vi } from "vitest"

import {
  registerBackupTools,
  registerDestinationTools,
  registerDomainTools,
  registerRedirectsTools,
  registerScheduleTools,
  registerServerTools,
  registerVolumeBackupTools,
} from "../src/tools"
import { captureTool } from "./support/tool-harness"

const { getMock, postMock } = vi.hoisted(() => ({
  getMock: vi.fn(),
  postMock: vi.fn(),
}))

vi.mock("../src/client/dokploy-client", () => ({
  getDokployClient: () => ({ get: getMock, post: postMock }),
}))

type Args = { action: string } & Record<string, unknown>

beforeEach(() => {
  getMock.mockReset()
  postMock.mockReset()
  getMock.mockImplementation(() => IO.succeed(undefined))
  postMock.mockImplementation(() => IO.succeed(undefined))
})

/**
 * Dokploy replaces these records whole, so a partial body is rejected, or resets what it leaves
 * out. `stored` is what Dokploy has, and nulls are values too.
 */
const CASES = [
  {
    register: registerBackupTools,
    router: "backup",
    id: "backupId",
    stored: {
      schedule: "0 2 * * *",
      prefix: "daily",
      destinationId: "d1",
      database: "db",
      serviceName: null,
      databaseType: "postgres",
      enabled: true,
      keepLatestCount: 7,
      metadata: null,
    },
    change: { enabled: false },
  },
  {
    register: registerDestinationTools,
    router: "destination",
    id: "destinationId",
    stored: {
      name: "s3",
      provider: "AWS",
      accessKey: "AK",
      bucket: "b",
      region: "r",
      endpoint: "https://s3.test",
      secretAccessKey: "SK",
      additionalFlags: ["--s3-no-check-bucket"],
    },
    change: { name: "renamed" },
  },
  {
    register: registerRedirectsTools,
    router: "redirects",
    id: "redirectId",
    stored: { regex: "^/a", replacement: "/b", permanent: true },
    change: { replacement: "/c" },
  },
  {
    register: registerScheduleTools,
    router: "schedule",
    id: "scheduleId",
    stored: { name: "n", cronExpression: "@daily", command: "ls" },
    change: { command: "pwd" },
  },
  {
    register: registerVolumeBackupTools,
    router: "volumeBackups",
    id: "volumeBackupId",
    stored: { name: "n", volumeName: "data", prefix: "p", cronExpression: "@daily", destinationId: "d1" },
    change: { prefix: "q" },
  },
  {
    register: registerServerTools,
    router: "server",
    id: "serverId",
    stored: {
      name: "edge",
      description: null,
      ipAddress: "1.2.3.4",
      port: 22,
      username: "root",
      sshKeyId: "k1",
      serverType: "deploy",
      enableDockerCleanup: false,
    },
    change: { name: "edge-2" },
  },
  {
    register: registerDomainTools,
    router: "domain",
    id: "domainId",
    stored: { host: "a.test" },
    change: { enabled: false },
  },
]

describe.each(CASES)("$router.update", ({ register, router, id, stored, change }) => {
  const update = (args: Record<string, unknown>) =>
    captureTool<Args>(register).execute({ action: "update", [id]: "x1", ...args })

  it("changes what was passed and sends the rest back as stored", async () => {
    getMock.mockReturnValueOnce(IO.succeed({ [id]: "x1", createdAt: "2026-01-01", ...stored }))
    await update(change)
    expect(getMock).toHaveBeenCalledWith(`${router}.one`, { [id]: "x1" })
    expect(postMock).toHaveBeenCalledWith(`${router}.update`, { [id]: "x1", ...stored, ...change })
  })

  it("does not read first when every field was passed", async () => {
    const passed = Object.fromEntries(Object.entries(stored).filter(([, value]) => value !== null))
    if (Object.keys(passed).length < Object.keys(stored).length) return
    await update(passed)
    expect(getMock).not.toHaveBeenCalled()
    expect(postMock).toHaveBeenCalledWith(`${router}.update`, { [id]: "x1", ...stored })
  })

  it("writes nothing when the read fails", async () => {
    getMock.mockReturnValueOnce(IO.fail(HttpErrors.httpStatusError(`${router}.one`, "GET", 500, "Internal", "boom")))
    await expect(update(change)).rejects.toThrow(/500/)
    expect(postMock).not.toHaveBeenCalled()
  })

  it("writes nothing when Dokploy does not return a field", async () => {
    getMock.mockReturnValueOnce(IO.succeed({ [id]: "x1" }))
    await expect(update(change)).rejects.toThrow(/Dokploy did not return .*nothing was saved/)
    expect(postMock).not.toHaveBeenCalled()
  })
})

it("a destination's stored keys travel back to Dokploy, never into the tool output", async () => {
  getMock.mockReturnValueOnce(IO.succeed(CASES[1].stored))
  const out = await captureTool<Args>(registerDestinationTools).execute({
    action: "update",
    destinationId: "d1",
    name: "renamed",
  })
  expect(out).toBe("Destination d1 updated.")
})
