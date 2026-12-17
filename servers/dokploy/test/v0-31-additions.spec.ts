import { IO } from "functype"
import { beforeEach, describe, expect, it, vi } from "vitest"

import {
  registerApplicationTools,
  registerBackupTools,
  registerComposeTools,
  registerDatabaseTools,
  registerDestinationTools,
  registerDomainTools,
  registerMountsTools,
  registerProjectTools,
  registerServerTools,
  registerSettingsTools,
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

/** What Dokploy v0.31 added to categories this server already covered. */
describe("Dokploy v0.31 additions: requests", () => {
  it.each([
    [registerApplicationTools, "highAvailabilityStatus", { applicationId: "a1" }, "application.highAvailabilityStatus"],
    [
      registerApplicationTools,
      "highAvailabilityReplicas",
      { applicationId: "a1" },
      "application.highAvailabilityReplicas",
    ],
    [registerServerTools, "setupLog", { serverId: "s1" }, "server.setupLog"],
    [registerBackupTools, "listFilesByBackup", { backupId: "b1" }, "backup.listBackupFilesByBackupId"],
    [registerMountsTools, "readFile", { mountId: "m1" }, "mounts.readFileContent"],
    [registerSettingsTools, "traefikOverview", { serverId: "s1" }, "settings.getTraefikOverview"],
    [registerSettingsTools, "certificateConflicts", { serverId: "s1" }, "settings.certificateConflicts"],
  ])("%o %s reads %j from %s", async (register, action, args, path) => {
    await captureTool<Args>(register).execute({ action, ...args })
    expect(getMock).toHaveBeenCalledWith(path, args)
  })

  it.each([
    [registerDomainTools, "restriction", "domain.restriction"],
    [registerSettingsTools, "panelPortStatus", "settings.getPanelPortStatus"],
  ])("%o %s takes no params", async (register, action, path) => {
    await captureTool<Args>(register).execute({ action })
    expect(getMock).toHaveBeenCalledWith(path)
  })

  it.each([
    [
      registerApplicationTools,
      "setHighAvailability",
      { applicationId: "a1", enabled: false },
      "application.setHighAvailability",
    ],
    [
      registerApplicationTools,
      "rebalanceHighAvailability",
      { applicationId: "a1" },
      "application.rebalanceHighAvailability",
    ],
    [registerSettingsTools, "updateTraefik", { serverId: "s1" }, "settings.updateTraefik"],
    [registerSettingsTools, "fixCertificateConflicts", { hosts: ["a.test"] }, "settings.fixCertificateConflicts"],
  ])("%o %s posts %j to %s", async (register, action, args, path) => {
    await captureTool<Args>(register).execute({ action, ...args })
    expect(postMock).toHaveBeenCalledWith(path, args)
  })

  it("setPanelPort sends enabled as enable", async () => {
    await captureTool<Args>(registerSettingsTools).execute({ action: "setPanelPort", enabled: false })
    expect(postMock).toHaveBeenCalledWith("settings.togglePanelPort", { enable: false })
  })

  it("reassign sends empty lists for what was not named, because Dokploy requires all three", async () => {
    const services = [{ id: "a1", type: "application" }]
    await captureTool<Args>(registerProjectTools).execute({ action: "reassign", userId: "u1", services })
    expect(postMock).toHaveBeenCalledWith("project.reassign", {
      userId: "u1",
      projectIds: [],
      environmentIds: [],
      services,
    })
  })

  it("compose update forwards attachDokployNetwork", async () => {
    const serviceNetworks = [
      { serviceName: "web", networkIds: [], detachDokployNetwork: false, attachDokployNetwork: true },
    ]
    await captureTool<Args>(registerComposeTools).execute({ action: "update", composeId: "c1", serviceNetworks })
    expect(postMock).toHaveBeenCalledWith("compose.update", { composeId: "c1", serviceNetworks })
  })
})

describe("Dokploy v0.31 additions: output", () => {
  it("getDownloadUrl returns the link and says it needs no login", async () => {
    postMock.mockReturnValueOnce(IO.succeed({ url: "https://s3.test/x?sig=1" }))
    const out = await captureTool<Args>(registerBackupTools).execute({
      action: "getDownloadUrl",
      backupId: "b1",
      fileName: "x.sql.gz",
    })
    expect(postMock).toHaveBeenCalledWith("backup.getDownloadUrl", { backupId: "b1", fileName: "x.sql.gz" })
    expect(out).toContain("https://s3.test/x?sig=1")
    expect(out).toContain("15 minutes")
  })

  it("setupLog shows the status and log, without the Swarm join token Docker prints", async () => {
    const log = "Initializing Docker Swarm\n    docker swarm join --token SWMTKN-1-abc123-def456 10.0.0.1:2377\ndone"
    getMock.mockReturnValueOnce(IO.succeed({ status: "done", log }))
    const out = await captureTool<Args>(registerServerTools).execute({ action: "setupLog", serverId: "s1" })
    expect(out).toContain("(done)")
    expect(out).toContain("[Swarm join token removed] 10.0.0.1:2377\ndone")
    expect(out).not.toContain("SWMTKN")
  })

  it.each([
    ["", "(empty file)"],
    ["a: 1", "a: 1"],
    [null, "No content: this is not a file mount, or its file is missing."],
  ])("mounts readFile renders %j", async (content, expected) => {
    getMock.mockReturnValueOnce(IO.succeed(content))
    expect(await captureTool<Args>(registerMountsTools).execute({ action: "readFile", mountId: "m1" })).toBe(expected)
  })

  it.each(["create", "get"])("destination %s shows that encryption is on, never the key", async (action) => {
    const encryptionKey = "sixteen-chars-or-more"
    const stored = { destinationId: "d1", name: "n", bucket: "b", encryptionEnabled: true, encryptionKey }
    getMock.mockReturnValueOnce(IO.succeed(stored))
    postMock.mockReturnValueOnce(IO.succeed(stored))
    const args = action === "get" ? { destinationId: "d1" } : { name: "n", encryptionEnabled: true, encryptionKey }
    const out = await captureTool<Args>(registerDestinationTools).execute({ action, ...args })
    expect(out).toContain("Backup Encryption: on")
    expect(out).not.toContain(encryptionKey)
    if (action === "create") {
      expect(postMock).toHaveBeenCalledWith(
        "destination.create",
        expect.objectContaining({ encryptionEnabled: true, encryptionKey }),
      )
    }
  })
})

describe("fields Dokploy would drop without an error", () => {
  it("domain update does not send a service id", async () => {
    await captureTool<Args>(registerDomainTools).execute({
      action: "update",
      domainId: "d1",
      host: "a.test",
      composeId: "c1",
      serviceName: "web",
    })
    expect(postMock).toHaveBeenCalledWith("domain.update", { domainId: "d1", host: "a.test", serviceName: "web" })
  })

  it("database create sends redis only the fields it has", async () => {
    postMock.mockReturnValueOnce(IO.succeed({ redisId: "r1", name: "r" }))
    await captureTool<Args>(registerDatabaseTools).execute({
      action: "create",
      dbType: "redis",
      name: "r",
      databaseName: "x",
      databasePassword: "p",
    })
    expect(postMock).toHaveBeenCalledWith("redis.create", { name: "r", databasePassword: "p" })
  })
})
