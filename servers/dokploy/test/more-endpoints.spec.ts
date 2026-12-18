import { IO } from "functype"
import { beforeEach, describe, expect, it, vi } from "vitest"

import {
  registerApplicationTools,
  registerComposeTools,
  registerDatabaseTools,
  registerDeploymentTools,
  registerGitProviderTools,
  registerInfrastructureTools,
  registerServerTools,
  registerSettingsTools,
} from "../src/tools"
import { formatApplication, formatDeploymentList } from "../src/utils/formatters"
import { captureTool } from "./support/tool-harness"

const { getMock, postMock } = vi.hoisted(() => ({
  getMock: vi.fn(),
  postMock: vi.fn(),
}))

vi.mock("../src/client/dokploy-client", () => ({
  getDokployClient: () => ({ get: getMock, post: postMock }),
  getOrganizationId: () => IO.succeed("org"),
}))

type Args = { action: string } & Record<string, unknown>

beforeEach(() => {
  getMock.mockReset()
  postMock.mockReset()
  getMock.mockImplementation(() => IO.succeed(undefined))
  postMock.mockImplementation(() => IO.succeed(undefined))
})

const app = (args: Args) => captureTool<Args>(registerApplicationTools).execute(args)
const compose = (args: Args) => captureTool<Args>(registerComposeTools).execute(args)
const gitProvider = (args: Args) => captureTool<Args>(registerGitProviderTools).execute(args)

describe("setSource", () => {
  it("maps the shared names onto GitLab's fields", async () => {
    await app({
      action: "setSource",
      applicationId: "a1",
      sourceType: "gitlab",
      owner: "team",
      repository: "web",
      branch: "main",
      providerId: "gl1",
      gitlabProjectId: 42,
      gitlabPathNamespace: "team/web",
      buildPath: "/app",
      watchPaths: ["src/**"],
    })
    expect(postMock).toHaveBeenCalledWith("application.update", {
      applicationId: "a1",
      sourceType: "gitlab",
      gitlabOwner: "team",
      gitlabRepository: "web",
      gitlabBranch: "main",
      gitlabId: "gl1",
      gitlabProjectId: 42,
      gitlabPathNamespace: "team/web",
      gitlabBuildPath: "/app",
      watchPaths: ["src/**"],
    })
  })

  it("takes githubId for GitHub, as update does", async () => {
    await app({
      action: "setSource",
      applicationId: "a1",
      sourceType: "github",
      owner: "o",
      repository: "r",
      branch: "main",
      githubId: "gh1",
      triggerType: "tag",
    })
    expect(postMock).toHaveBeenCalledWith("application.update", {
      applicationId: "a1",
      sourceType: "github",
      owner: "o",
      repository: "r",
      branch: "main",
      githubId: "gh1",
      triggerType: "tag",
    })
  })

  it("sends nothing and names what is missing", async () => {
    await expect(
      app({ action: "setSource", applicationId: "a1", sourceType: "gitlab", owner: "o", repository: "r", branch: "b" }),
    ).rejects.toThrow("providerId, gitlabProjectId, gitlabPathNamespace")
    await expect(app({ action: "setSource", applicationId: "a1" })).rejects.toThrow("sourceType")
    expect(postMock).not.toHaveBeenCalled()
  })

  it("sends a private image's registry login, and never echoes the password", async () => {
    const out = await app({
      action: "setSource",
      applicationId: "a1",
      sourceType: "docker",
      dockerImage: "ghcr.io/o/web:1",
      registryUsername: "bot",
      registryPassword: "s3cret-pw",
      registryUrl: "ghcr.io",
    })
    expect(postMock).toHaveBeenCalledWith("application.update", {
      applicationId: "a1",
      sourceType: "docker",
      dockerImage: "ghcr.io/o/web:1",
      username: "bot",
      password: "s3cret-pw",
      registryUrl: "ghcr.io",
    })
    expect(out).not.toContain("s3cret-pw")
  })

  it("clears a stored registry login when moving to a public image", async () => {
    await app({ action: "setSource", applicationId: "a1", sourceType: "docker", dockerImage: "nginx:1" })
    expect(postMock).toHaveBeenCalledWith("application.update", {
      applicationId: "a1",
      sourceType: "docker",
      dockerImage: "nginx:1",
      username: null,
      password: null,
      registryUrl: null,
    })
  })

  it.each([
    [app, "application.one", { applicationId: "a1" }, { sourceType: "docker" }],
    [compose, "compose.one", { composeId: "c1" }, { sourceType: "raw" }],
  ])("disconnectSource refuses a service that has no git source (%#)", async (run, path, ids, stored) => {
    getMock.mockReturnValueOnce(IO.succeed(stored))
    await expect(run({ action: "disconnectSource", ...ids })).rejects.toThrow("nothing was changed")
    expect(getMock).toHaveBeenCalledWith(path, ids)
    expect(postMock).not.toHaveBeenCalled()
  })

  it("disconnectSource warns that the source is left empty", async () => {
    getMock.mockReturnValueOnce(IO.succeed({ sourceType: "gitlab" }))
    const out = await app({ action: "disconnectSource", applicationId: "a1" })
    expect(postMock).toHaveBeenCalledWith("application.disconnectGitProvider", { applicationId: "a1" })
    expect(out).toContain("run setSource before the next deploy")
  })

  it("clearDeployments says the records stay", async () => {
    const out = await compose({ action: "clearDeployments", composeId: "c1" })
    expect(out).toContain("records stay")
  })

  it("convertedCompose says when there is no file yet", async () => {
    getMock.mockReturnValueOnce(IO.succeed("null\n"))
    expect(await compose({ action: "convertedCompose", composeId: "c1" })).toContain(
      "no compose file on the server yet",
    )
  })

  it("leaves the build path out for compose, which has composePath instead", async () => {
    await compose({
      action: "setSource",
      composeId: "c1",
      sourceType: "bitbucket",
      owner: "ws",
      repository: "Stack",
      repositorySlug: "stack",
      branch: "main",
      providerId: "bb1",
      buildPath: "/ignored",
      composePath: "./deploy/compose.yml",
    })
    expect(postMock).toHaveBeenCalledWith("compose.update", {
      composeId: "c1",
      sourceType: "bitbucket",
      bitbucketOwner: "ws",
      bitbucketRepository: "Stack",
      bitbucketRepositorySlug: "stack",
      bitbucketBranch: "main",
      bitbucketId: "bb1",
      composePath: "./deploy/compose.yml",
    })
  })

  it("points a compose service at a plain git URL", async () => {
    await compose({
      action: "setSource",
      composeId: "c1",
      sourceType: "git",
      customGitUrl: "git@example.test:o/r.git",
      branch: "main",
      customGitSSHKeyId: "k1",
    })
    expect(postMock).toHaveBeenCalledWith("compose.update", {
      composeId: "c1",
      sourceType: "git",
      customGitUrl: "git@example.test:o/r.git",
      customGitBranch: "main",
      customGitSSHKeyId: "k1",
    })
  })

  it("sends raw compose files to update", async () => {
    await expect(compose({ action: "setSource", composeId: "c1", sourceType: "raw" })).rejects.toThrow("use update")
    expect(postMock).not.toHaveBeenCalled()
  })
})

describe("compose templates", () => {
  const catalogue = [
    { id: "plausible", name: "Plausible", description: "Web analytics", tags: ["analytics"] },
    { id: "umami", name: "Umami", description: "Simple analytics", tags: ["analytics"] },
    { id: "n8n", name: "n8n", description: "Workflow automation", tags: ["automation"] },
  ]

  it("filters by tag and text, one line each", async () => {
    getMock.mockReturnValue(IO.succeed(catalogue))
    const byTag = await compose({ action: "templates", tag: "analytics" })
    expect(byTag).toContain("**plausible**")
    expect(byTag).toContain("**umami**")
    expect(byTag).not.toContain("n8n")
    const byText = await compose({ action: "templates", q: "workflow" })
    expect(byText).toContain("**n8n**")
    expect(byText).toContain("(1 of 3)")
  })

  it("says when the list is cut short", async () => {
    getMock.mockReturnValue(IO.succeed(catalogue))
    expect(await compose({ action: "templates", limit: 1 })).toContain("showing 1 of 3")
  })

  it("deployTemplate names the new service and keeps its generated env out", async () => {
    postMock.mockReturnValueOnce(
      IO.succeed({
        composeId: "c9",
        appName: "proj-plausible-abc123",
        env: "SECRET_KEY_BASE=generated-secret",
        skippedDomains: ["plausible.example.test"],
      }),
    )
    const out = await compose({ action: "deployTemplate", templateId: "plausible", environmentId: "e1" })
    expect(postMock).toHaveBeenCalledWith("compose.deployTemplate", { id: "plausible", environmentId: "e1" })
    expect(out).toContain("composeId: c9")
    expect(out).toContain("not deployed yet")
    expect(out).toContain("plausible.example.test")
    expect(out).not.toContain("generated-secret")
  })
})

describe("git providers", () => {
  it("lists ids and URLs from gitProvider.getAll", async () => {
    getMock.mockReturnValueOnce(
      IO.succeed([
        {
          gitProviderId: "gp1",
          name: "Company GitLab",
          providerType: "gitlab",
          gitlab: { gitlabId: "gl1", gitlabUrl: "https://gitlab.example.test", isConfigured: false },
        },
        {
          gitProviderId: "gp2",
          name: "Old Bitbucket",
          providerType: "bitbucket",
          bitbucket: { bitbucketId: "bb1", bitbucketUsername: "ws", isDeprecated: true },
        },
      ]),
    )
    const out = await gitProvider({ action: "list" })
    expect(getMock).toHaveBeenCalledWith("gitProvider.getAll")
    expect(out).toContain("providerId: gl1 | gitProviderId: gp1 | https://gitlab.example.test | not set up")
    expect(out).toContain("providerId: bb1 | gitProviderId: gp2 | ws | uses a deprecated app password")
  })

  it("prints what setSource needs for a GitLab repository", async () => {
    getMock.mockReturnValueOnce(IO.succeed([{ id: 42, name: "web", url: "team/web", owner: { username: "team" } }]))
    const out = await gitProvider({ action: "repositories", providerType: "gitlab", providerId: "gl1" })
    expect(getMock).toHaveBeenCalledWith("gitlab.getGitlabRepositories", { gitlabId: "gl1" })
    expect(out).toContain("owner: team, repository: web (gitlabProjectId: 42, gitlabPathNamespace: team/web)")
  })

  it("reads GitHub's own repository shape", async () => {
    getMock.mockReturnValueOnce(
      IO.succeed([{ name: "api", owner: { login: "acme" }, default_branch: "main", private: true }]),
    )
    const out = await gitProvider({ action: "repositories", providerType: "github", providerId: "gh1" })
    expect(out).toContain("owner: acme, repository: api (default branch: main, private)")
  })

  it.each([
    ["gitea", {}, "gitea.getGiteaBranches", { owner: "o", repositoryName: "r", giteaId: "p1" }],
    ["gitlab", { gitlabProjectId: 42 }, "gitlab.getGitlabBranches", { owner: "o", repo: "r", gitlabId: "p1", id: 42 }],
    ["github", {}, "github.getGithubBranches", { owner: "o", repo: "r", githubId: "p1" }],
  ])("%s branches use that provider's parameter names", async (providerType, extra, path, params) => {
    getMock.mockReturnValueOnce(IO.succeed([{ name: "main" }, { name: "dev" }]))
    const out = await gitProvider({
      action: "branches",
      providerType,
      providerId: "p1",
      owner: "o",
      repository: "r",
      ...extra,
    })
    expect(getMock).toHaveBeenCalledWith(path, params)
    expect(out).toContain("- main\n- dev")
  })

  it("GitLab branches need the project id, which Dokploy otherwise answers with nothing", async () => {
    await expect(
      gitProvider({ action: "branches", providerType: "gitlab", providerId: "p1", owner: "o", repository: "r" }),
    ).rejects.toThrow("gitlabProjectId")
    expect(getMock).not.toHaveBeenCalled()
  })

  it("Bitbucket branches use the slug when given", async () => {
    getMock.mockReturnValueOnce(IO.succeed([{ name: "main" }]))
    await gitProvider({
      action: "branches",
      providerType: "bitbucket",
      providerId: "bb1",
      owner: "ws",
      repository: "My Service",
      repositorySlug: "my-service",
    })
    expect(getMock).toHaveBeenCalledWith("bitbucket.getBitbucketBranches", {
      owner: "ws",
      repo: "my-service",
      bitbucketId: "bb1",
    })
  })

  it("testConnection sends only the provider's id", async () => {
    postMock.mockReturnValueOnce(IO.succeed("Found 3 repositories"))
    const out = await gitProvider({ action: "testConnection", providerType: "bitbucket", providerId: "bb1" })
    expect(postMock).toHaveBeenCalledWith("bitbucket.testConnection", { bitbucketId: "bb1" })
    expect(out).toContain("Found 3 repositories")
  })
})

describe("logs, rollbacks and Swarm", () => {
  it("reads a database's logs with that engine's id field", async () => {
    getMock.mockReturnValueOnce(IO.succeed("ready to accept connections"))
    const out = await captureTool<Args>(registerDatabaseTools).execute({
      action: "readLogs",
      dbType: "mongo",
      databaseId: "m1",
      tail: 50,
      since: "1h",
    })
    expect(getMock).toHaveBeenCalledWith("mongo.readLogs", { mongoId: "m1", tail: "50", since: "1h" })
    expect(out).toContain("ready to accept connections")
  })

  it("rolls back by rollbackId", async () => {
    await captureTool<Args>(registerDeploymentTools).execute({ action: "rollback", rollbackId: "rb1" })
    expect(postMock).toHaveBeenCalledWith("rollback.rollback", { rollbackId: "rb1" })
  })

  it("shows a deployment's rollback id", () => {
    const out = formatDeploymentList([{ deploymentId: "d1", status: "done", rollbackId: "rb1" }])
    expect(out).toContain("Rollback ID: rb1")
  })

  it("reads Dokploy's own host when no serverId is given", async () => {
    getMock.mockReturnValueOnce(IO.succeed([{ ID: "n1", Role: "manager" }]))
    const out = await captureTool<Args>(registerServerTools).execute({ action: "swarmNodes" })
    expect(getMock).toHaveBeenCalledWith("swarm.getNodes", undefined)
    expect(out).toContain('"ID": "n1"')
  })

  it("removes any join token from node details", async () => {
    getMock.mockReturnValueOnce(IO.succeed({ ID: "n1", Token: "SWMTKN-1-abc-def" }))
    const out = await captureTool<Args>(registerServerTools).execute({
      action: "swarmNodeInfo",
      nodeId: "n1",
      serverId: "s1",
    })
    expect(getMock).toHaveBeenCalledWith("swarm.getNodeInfo", { nodeId: "n1", serverId: "s1" })
    expect(out).not.toContain("SWMTKN")
  })

  it("infrastructureHealth reads Dokploy's health check", async () => {
    getMock.mockReturnValueOnce(IO.succeed({ postgres: { status: "healthy" }, traefik: { status: "healthy" } }))
    const out = await captureTool<Args>(registerSettingsTools).execute({ action: "infrastructureHealth" })
    expect(getMock).toHaveBeenCalledWith("settings.checkInfrastructureHealth")
    expect(out).toContain("traefik")
  })
})

describe("port, auth and certificate updates", () => {
  const infra = (args: Args) => captureTool<Args>(registerInfrastructureTools).execute(args)

  it("updatePort keeps the stored values it was not given", async () => {
    getMock.mockReturnValueOnce(
      IO.succeed({ portId: "p1", publishedPort: 8080, targetPort: 80, protocol: "udp", publishMode: "host" }),
    )
    await infra({ action: "updatePort", portId: "p1", publishedPort: 9090 })
    expect(getMock).toHaveBeenCalledWith("port.one", { portId: "p1" })
    expect(postMock).toHaveBeenCalledWith("port.update", {
      portId: "p1",
      publishedPort: 9090,
      targetPort: 80,
      protocol: "udp",
      publishMode: "host",
    })
  })

  it("updateAuth keeps the stored password and never echoes one", async () => {
    getMock.mockReturnValueOnce(IO.succeed({ securityId: "s1", username: "old", password: "stored-pw" }))
    const out = await infra({ action: "updateAuth", securityId: "s1", username: "new" })
    expect(postMock).toHaveBeenCalledWith("security.update", {
      securityId: "s1",
      username: "new",
      password: "stored-pw",
    })
    expect(out).not.toContain("stored-pw")
  })

  it("updateCert needs something to change", async () => {
    await expect(infra({ action: "updateCert", certificateId: "c1" })).rejects.toThrow("at least one")
    await infra({ action: "updateCert", certificateId: "c1", name: "wildcard" })
    expect(postMock).toHaveBeenCalledWith("certificates.update", { certificateId: "c1", name: "wildcard" })
  })

  it("application output lists port and auth ids, but no password", () => {
    const out = formatApplication({
      applicationId: "a1",
      name: "web",
      appName: "web-abc",
      applicationStatus: "done",
      environmentId: "e1",
      rollbackActive: true,
      ports: [{ portId: "p1", publishedPort: 8080, targetPort: 80, protocol: "tcp", publishMode: "ingress" }],
      security: [{ securityId: "s1", username: "admin", password: "hunter2-secret" } as never],
    })
    expect(out).toContain("Ports: 8080->80/tcp ingress (ID: p1)")
    expect(out).toContain("Basic Auth: admin (ID: s1)")
    expect(out).toContain("Rollbacks: on")
    expect(out).not.toContain("hunter2-secret")
  })
})
