import { HttpErrors, IO } from "functype"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { registerApplicationTools } from "../src/tools/application-tools"
import { captureTool } from "./support/tool-harness"

const { getMock, postMock } = vi.hoisted(() => ({
  getMock: vi.fn(),
  postMock: vi.fn(),
}))

vi.mock("../src/client/dokploy-client", () => ({
  getDokployClient: () => ({ get: getMock, post: postMock }),
}))

type AppArgs = {
  action: string
  applicationId?: string
  name?: string
  environmentId?: string
  description?: string
  serverId?: string
  targetEnvironmentId?: string
  redeploy?: boolean
  title?: string
  deployDescription?: string
  dockerImage?: string
  command?: string
  memoryLimit?: number
  cpuLimit?: number
  shmSize?: number | null
  logDriverSwarm?: { Name: string; Options?: Record<string, string> } | null
  replicas?: number
  autoDeploy?: boolean
  appName?: string
  sourceType?: string
  repository?: string
  owner?: string
  branch?: string
  customGitUrl?: string
  customGitBranch?: string
  githubId?: string
  networkIds?: string[]
  detachDokployNetwork?: boolean
  env?: string
  set?: string
  unset?: string[]
  buildArgs?: string
  buildSecrets?: string
  createEnvFile?: boolean
  buildType?: string
  dockerfile?: string
  dockerContextPath?: string
  dockerBuildStage?: string
  publishDirectory?: string
  isStaticSpa?: boolean
  traefikConfig?: string
  tail?: number
  since?: string
  search?: string
}

const tool = captureTool<AppArgs>(registerApplicationTools)

beforeEach(() => {
  getMock.mockReset()
  postMock.mockReset()
  getMock.mockImplementation(() => IO.succeed(undefined))
  postMock.mockImplementation(() => IO.succeed(undefined))
})

describe("dokploy_application metadata", () => {
  it("registers with the expected name", () => {
    expect(tool.name).toBe("dokploy_application")
    expect(tool.description).toContain("Manage applications")
  })
})

describe("dokploy_application create/get/update/move", () => {
  it("create posts application.create with required fields", async () => {
    postMock.mockReturnValueOnce(
      IO.succeed({
        applicationId: "a1",
        name: "N",
        appName: "n",
        applicationStatus: "idle",
        environmentId: "env",
      }),
    )
    await tool.execute({
      action: "create",
      name: "N",
      environmentId: "env",
      description: "desc",
      serverId: "srv-1",
    })
    expect(postMock).toHaveBeenCalledWith("application.create", {
      name: "N",
      environmentId: "env",
      description: "desc",
      serverId: "srv-1",
    })
  })

  it("create omits optional fields when not provided", async () => {
    postMock.mockReturnValueOnce(
      IO.succeed({
        applicationId: "a1",
        name: "N",
        appName: "n",
        applicationStatus: "idle",
        environmentId: "env",
      }),
    )
    await tool.execute({ action: "create", name: "N", environmentId: "env" })
    expect(postMock).toHaveBeenCalledWith("application.create", { name: "N", environmentId: "env" })
  })

  it("get calls application.one", async () => {
    getMock.mockReturnValueOnce(
      IO.succeed({
        applicationId: "a1",
        name: "N",
        appName: "n",
        applicationStatus: "running",
        environmentId: "env",
      }),
    )
    await tool.execute({ action: "get", applicationId: "a1" })
    expect(getMock).toHaveBeenCalledWith("application.one", { applicationId: "a1" })
  })

  it("update sends only defined fields plus applicationId", async () => {
    await tool.execute({
      action: "update",
      applicationId: "a1",
      name: "new",
      memoryLimit: 1024,
      autoDeploy: true,
      repository: "repo",
      owner: "org",
      branch: "main",
    })
    expect(postMock).toHaveBeenCalledWith("application.update", {
      applicationId: "a1",
      name: "new",
      memoryLimit: "1024",
      autoDeploy: true,
      repository: "repo",
      owner: "org",
      branch: "main",
    })
  })

  it("update sends resource limits as text, which is the only form Dokploy accepts", async () => {
    const logDriverSwarm = { Name: "json-file", Options: { "max-size": "10m" } }
    await tool.execute({
      action: "update",
      applicationId: "a1",
      memoryLimit: 1073741824,
      cpuLimit: 2000000000,
      shmSize: 67108864,
      logDriverSwarm,
    })
    expect(postMock).toHaveBeenCalledWith("application.update", {
      applicationId: "a1",
      memoryLimit: "1073741824",
      cpuLimit: "2000000000",
      shmSize: "67108864",
      logDriverSwarm,
    })
  })

  it("update clears shmSize and logDriverSwarm with null", async () => {
    await tool.execute({ action: "update", applicationId: "a1", shmSize: null, logDriverSwarm: null })
    expect(postMock).toHaveBeenCalledWith("application.update", {
      applicationId: "a1",
      shmSize: null,
      logDriverSwarm: null,
    })
  })

  it("move sends targetEnvironmentId", async () => {
    await tool.execute({
      action: "move",
      applicationId: "a1",
      targetEnvironmentId: "env-2",
    })
    expect(postMock).toHaveBeenCalledWith("application.move", {
      applicationId: "a1",
      targetEnvironmentId: "env-2",
    })
  })
})

describe("dokploy_application deploy branch", () => {
  it("deploy (default) posts to application.deploy", async () => {
    await tool.execute({
      action: "deploy",
      applicationId: "a1",
      title: "t",
      deployDescription: "d",
    })
    expect(postMock).toHaveBeenCalledWith("application.deploy", {
      applicationId: "a1",
      title: "t",
      description: "d",
    })
  })

  it("deploy with redeploy=true posts to application.redeploy", async () => {
    await tool.execute({ action: "deploy", applicationId: "a1", redeploy: true })
    expect(postMock).toHaveBeenCalledWith("application.redeploy", { applicationId: "a1" })
  })

  it("deploy result message distinguishes redeploy vs deploy", async () => {
    const r1 = (await tool.execute({ action: "deploy", applicationId: "a1" })) as string
    expect(r1).toContain("Deployment triggered")
    const r2 = (await tool.execute({ action: "deploy", applicationId: "a1", redeploy: true })) as string
    expect(r2).toContain("Redeployment triggered")
  })
})

describe("dokploy_application simple actions", () => {
  const simpleActions = [
    "start",
    "stop",
    "delete",
    "markRunning",
    "refreshToken",
    "cleanQueues",
    "killBuild",
    "cancelDeployment",
  ] as const

  it.each(simpleActions)("%s posts application.{action} with just applicationId", async (action) => {
    await tool.execute({ action, applicationId: "a1" })
    expect(postMock).toHaveBeenCalledWith(`application.${action}`, { applicationId: "a1" })
  })
})

describe("dokploy_application reload/saveEnvironment/saveBuildType", () => {
  it("reload sends applicationId + appName", async () => {
    await tool.execute({ action: "reload", applicationId: "a1", appName: "my-app" })
    expect(postMock).toHaveBeenCalledWith("application.reload", {
      applicationId: "a1",
      appName: "my-app",
    })
  })

  // What Dokploy has stored for the application before each env write.
  const storedApp = {
    applicationId: "a1",
    name: "N",
    appName: "n",
    applicationStatus: "running",
    environmentId: "env",
    env: "OLD=1",
    buildArgs: "NEXT_PUBLIC_URL=https://example.test",
    buildSecrets: "NPM_TOKEN=t",
    createEnvFile: true,
  }

  it("saveEnvironment replaces env and keeps the stored build args, build secrets and createEnvFile", async () => {
    getMock.mockReturnValueOnce(IO.succeed(storedApp))
    await tool.execute({
      action: "saveEnvironment",
      applicationId: "a1",
      env: "FOO=1",
    })
    expect(getMock).toHaveBeenCalledWith("application.one", { applicationId: "a1" })
    expect(postMock).toHaveBeenCalledWith("application.saveEnvironment", {
      applicationId: "a1",
      env: "FOO=1",
      buildArgs: "NEXT_PUBLIC_URL=https://example.test",
      buildSecrets: "NPM_TOKEN=t",
      createEnvFile: true,
    })
  })

  it("saveEnvironment without env keeps the stored env and changes only what is passed", async () => {
    getMock.mockReturnValueOnce(IO.succeed(storedApp))
    await tool.execute({
      action: "saveEnvironment",
      applicationId: "a1",
      buildArgs: "",
      createEnvFile: false,
    })
    expect(postMock).toHaveBeenCalledWith("application.saveEnvironment", {
      applicationId: "a1",
      env: "OLD=1",
      buildArgs: "",
      buildSecrets: "NPM_TOKEN=t",
      createEnvFile: false,
    })
  })

  it("saveEnvironment sends null and false for an application that has none stored", async () => {
    getMock.mockReturnValueOnce(
      IO.succeed({ ...storedApp, env: null, buildArgs: null, buildSecrets: null, createEnvFile: undefined }),
    )
    await tool.execute({ action: "saveEnvironment", applicationId: "a1", env: "FOO=1" })
    expect(postMock).toHaveBeenCalledWith("application.saveEnvironment", {
      applicationId: "a1",
      env: "FOO=1",
      buildArgs: null,
      buildSecrets: null,
      createEnvFile: false,
    })
  })
})

describe("dokploy_application setEnvVars / getEnvKeys / getEnvValuesUnsafe", () => {
  const baseApp = {
    applicationId: "a1",
    name: "N",
    appName: "n",
    applicationStatus: "running",
    environmentId: "env",
    buildArgs: null,
    buildSecrets: null,
  }

  it("setEnvVars reads current env, merges, and posts saveEnvironment with the merged blob", async () => {
    getMock.mockReturnValueOnce(IO.succeed({ ...baseApp, env: "FOO=1\nBAR=2" }))
    const result = (await tool.execute({
      action: "setEnvVars",
      applicationId: "a1",
      set: "BAR=99\nNEW=value",
      unset: ["FOO"],
    })) as string

    expect(getMock).toHaveBeenCalledWith("application.one", { applicationId: "a1" })
    expect(postMock).toHaveBeenCalledWith("application.saveEnvironment", {
      applicationId: "a1",
      env: "BAR=99\nNEW=value",
      createEnvFile: false,
      buildArgs: null,
      buildSecrets: null,
    })
    expect(result).toContain("set 2 (BAR, NEW)")
    expect(result).toContain("unset 1 (FOO)")
    expect(result).toContain("2 vars total")
    expect(result).not.toContain("value")
    expect(result).not.toContain("99")
  })

  it("setEnvVars keeps the stored build args, build secrets and createEnvFile", async () => {
    getMock.mockReturnValueOnce(
      IO.succeed({
        ...baseApp,
        env: "FOO=1",
        buildArgs: "NEXT_PUBLIC_URL=https://example.test",
        buildSecrets: "NPM_TOKEN=t",
        createEnvFile: true,
      }),
    )
    await tool.execute({ action: "setEnvVars", applicationId: "a1", set: "BAR=2" })

    expect(postMock).toHaveBeenCalledWith("application.saveEnvironment", {
      applicationId: "a1",
      env: "FOO=1\nBAR=2",
      buildArgs: "NEXT_PUBLIC_URL=https://example.test",
      buildSecrets: "NPM_TOKEN=t",
      createEnvFile: true,
    })
  })

  it.each(["saveEnvironment", "setEnvVars"])(
    "%s writes nothing when Dokploy does not return the stored build args",
    async (action) => {
      getMock.mockReturnValueOnce(
        IO.succeed({
          applicationId: "a1",
          name: "N",
          appName: "n",
          applicationStatus: "running",
          environmentId: "env",
        }),
      )
      await expect(tool.execute({ action, applicationId: "a1", set: "A=1", env: "A=1" })).rejects.toThrow(
        /did not return buildArgs/,
      )
      expect(postMock).not.toHaveBeenCalled()
    },
  )

  it.each(["saveEnvironment", "setEnvVars"])("%s writes nothing when reading the application fails", async (action) => {
    getMock.mockReturnValueOnce(IO.fail(HttpErrors.httpStatusError("application.one", "GET", 500, "Internal", "boom")))
    await expect(tool.execute({ action, applicationId: "a1", set: "A=1", env: "A=1" })).rejects.toThrow()
    expect(postMock).not.toHaveBeenCalled()
  })

  it("getEnvKeys returns sorted KEY names only (no values)", async () => {
    getMock.mockReturnValueOnce(IO.succeed({ ...baseApp, env: "Z=zee\nA=eh\nM=em" }))
    const result = (await tool.execute({ action: "getEnvKeys", applicationId: "a1" })) as string
    expect(result).toContain("A\nM\nZ")
    expect(result).not.toContain("zee")
    expect(result).not.toContain("eh")
    expect(result).not.toContain("em")
    expect(postMock).not.toHaveBeenCalled()
  })

  it("getEnvKeys reports 'no env vars set' when empty", async () => {
    getMock.mockReturnValueOnce(IO.succeed(baseApp))
    const result = (await tool.execute({ action: "getEnvKeys", applicationId: "a1" })) as string
    expect(result).toContain("No env vars set")
  })

  it("getEnvValuesUnsafe echoes the raw env blob with an explicit warning", async () => {
    getMock.mockReturnValueOnce(IO.succeed({ ...baseApp, env: "SECRET=hunter2" }))
    const result = (await tool.execute({ action: "getEnvValuesUnsafe", applicationId: "a1" })) as string
    expect(result).toContain("SECRET=hunter2")
    expect(result).toContain("UNSAFE")
  })

  const storedBuild = {
    buildType: "nixpacks",
    dockerfile: "Dockerfile",
    dockerContextPath: "./app",
    dockerBuildStage: null,
    herokuVersion: "24",
    railpackVersion: "0.15.4",
  }

  it("saveBuildType keeps the stored value of everything that was not passed", async () => {
    getMock.mockReturnValueOnce(IO.succeed({ ...baseApp, ...storedBuild }))
    await tool.execute({ action: "saveBuildType", applicationId: "a1", buildType: "dockerfile" })
    expect(getMock).toHaveBeenCalledWith("application.one", { applicationId: "a1" })
    expect(postMock).toHaveBeenCalledWith("application.saveBuildType", {
      applicationId: "a1",
      ...storedBuild,
      buildType: "dockerfile",
    })
  })

  it("saveBuildType sends publishDirectory and isStaticSpa only when passed", async () => {
    getMock.mockReturnValueOnce(IO.succeed({ ...baseApp, ...storedBuild, publishDirectory: "old" }))
    const passed = { buildType: "static", publishDirectory: "dist", isStaticSpa: true }
    await tool.execute({ action: "saveBuildType", applicationId: "a1", ...passed })
    expect(postMock).toHaveBeenCalledWith("application.saveBuildType", {
      applicationId: "a1",
      ...storedBuild,
      ...passed,
    })
  })
})

describe("dokploy_application traefikConfig / readMonitoring", () => {
  it("traefikConfig without value reads config via GET", async () => {
    getMock.mockReturnValueOnce(IO.succeed("some: yaml"))
    const result = (await tool.execute({ action: "traefikConfig", applicationId: "a1" })) as string
    expect(getMock).toHaveBeenCalledWith("application.readTraefikConfig", { applicationId: "a1" })
    expect(result).toContain("some: yaml")
    expect(postMock).not.toHaveBeenCalled()
  })

  it("traefikConfig with value writes via POST", async () => {
    await tool.execute({
      action: "traefikConfig",
      applicationId: "a1",
      traefikConfig: "updated: config",
    })
    expect(postMock).toHaveBeenCalledWith("application.updateTraefikConfig", {
      applicationId: "a1",
      traefikConfig: "updated: config",
    })
    expect(getMock).not.toHaveBeenCalled()
  })

  it("readMonitoring looks up the app name and reads its service's metrics", async () => {
    getMock.mockReturnValueOnce(IO.succeed({ applicationId: "a1", appName: "my-app" }))
    getMock.mockReturnValueOnce(
      IO.succeed({
        enabled: true,
        points: [
          {
            timestamp: Date.UTC(2026, 11, 19, 12),
            replicas: 2,
            cpu: 120,
            memUsed: 1024 ** 2,
            memLimit: 1024 ** 3,
            netRx: 0,
            netTx: 0,
            diskRead: 0,
            diskWrite: 0,
          },
        ],
      }),
    )
    const result = (await tool.execute({ action: "readMonitoring", applicationId: "a1", range: "24h" })) as string
    expect(getMock).toHaveBeenNthCalledWith(1, "application.one", { applicationId: "a1" })
    expect(getMock).toHaveBeenNthCalledWith(2, "server.getAgentContainerMetrics", {
      serviceId: "a1",
      appName: "my-app",
      range: "24h",
    })
    expect(result).toContain("# Monitoring: my-app, last 24h")
    expect(result).toContain("| 2026-12-19 12:00 | 2 | 120.0% | 1.0 MB / 1.0 GB |")
  })

  it("readMonitoring ignores a passed appName, which could be stale and hide the data", async () => {
    getMock.mockReturnValueOnce(IO.succeed({ applicationId: "a1", appName: "my-app" }))
    getMock.mockReturnValueOnce(IO.succeed({ enabled: true, points: [] }))
    const result = await tool.execute({ action: "readMonitoring", applicationId: "a1", appName: "old-name" })
    expect(getMock).toHaveBeenLastCalledWith("server.getAgentContainerMetrics", {
      serviceId: "a1",
      appName: "my-app",
      range: "1h",
    })
    expect(result).toContain("It may not have been running")
  })

  it("readMonitoring says when the app's server has no agent", async () => {
    getMock.mockReturnValueOnce(IO.succeed({ applicationId: "a1", appName: "my-app" }))
    getMock.mockReturnValueOnce(IO.succeed({ enabled: false, points: [] }))
    const result = await tool.execute({ action: "readMonitoring", applicationId: "a1" })
    expect(result).toContain("isn't set up on the server my-app runs on")
  })

  it("readMonitoring needs applicationId, since a name alone can't say which server", async () => {
    await expect(tool.execute({ action: "readMonitoring", appName: "my-app" })).rejects.toThrow("applicationId")
    expect(getMock).not.toHaveBeenCalled()
  })
})

describe("dokploy_application readLogs", () => {
  it("GETs application.readLogs with only applicationId by default", async () => {
    getMock.mockReturnValueOnce(IO.succeed("log line"))
    const result = (await tool.execute({ action: "readLogs", applicationId: "a1" })) as string
    expect(getMock).toHaveBeenCalledWith("application.readLogs", { applicationId: "a1" })
    expect(result).toContain("Application Logs (a1)")
    expect(result).toContain("log line")
  })

  it("forwards tail/since/search as query params (tail stringified)", async () => {
    getMock.mockReturnValueOnce(IO.succeed(""))
    await tool.execute({
      action: "readLogs",
      applicationId: "a1",
      tail: 500,
      since: "1h",
      search: "error",
    })
    expect(getMock).toHaveBeenCalledWith("application.readLogs", {
      applicationId: "a1",
      tail: "500",
      since: "1h",
      search: "error",
    })
  })
})

describe("dokploy_application network attachment", () => {
  it("update forwards networkIds and detachDokployNetwork", async () => {
    await tool.execute({
      action: "update",
      applicationId: "app-1",
      networkIds: ["net-1", "net-2"],
      detachDokployNetwork: true,
    })
    expect(postMock).toHaveBeenCalledWith("application.update", {
      applicationId: "app-1",
      networkIds: ["net-1", "net-2"],
      detachDokployNetwork: true,
    })
  })

  it("omits both when not supplied", async () => {
    await tool.execute({ action: "update", applicationId: "app-1", name: "renamed" })
    expect(postMock).toHaveBeenCalledWith("application.update", { applicationId: "app-1", name: "renamed" })
  })

  it("forwards an empty networkIds array as a deliberate detach-all", async () => {
    await tool.execute({ action: "update", applicationId: "app-1", networkIds: [] })
    expect(postMock).toHaveBeenCalledWith("application.update", { applicationId: "app-1", networkIds: [] })
  })
})

describe("dokploy_application deployNginxQuickstart", () => {
  it("POSTs environmentId and serverId and reports the new app", async () => {
    postMock.mockReturnValueOnce(IO.succeed({ applicationId: "app-9", domainUrl: "http://hello.traefik.me" }))
    const out = (await tool.execute({ action: "deployNginxQuickstart", environmentId: "e1", serverId: "s1" })) as string
    expect(postMock).toHaveBeenCalledWith("application.deployNginxQuickstart", { environmentId: "e1", serverId: "s1" })
    expect(out).toContain("deployment queued")
    expect(out).toContain("applicationId: app-9")
    expect(out).toContain("URL: http://hello.traefik.me")
  })

  it("omits serverId when absent", async () => {
    await tool.execute({ action: "deployNginxQuickstart", environmentId: "e1" })
    expect(postMock).toHaveBeenCalledWith("application.deployNginxQuickstart", { environmentId: "e1" })
  })

  it("requires environmentId", async () => {
    await expect(tool.execute({ action: "deployNginxQuickstart" })).rejects.toThrow(/requires environmentId/)
    expect(postMock).not.toHaveBeenCalled()
  })
})
