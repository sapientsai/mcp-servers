import { IO } from "functype"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { registerApplicationTools, registerComposeTools, registerGitProviderTools } from "../src/tools"
import { captureTool } from "./support/tool-harness"

const { getMock, postMock } = vi.hoisted(() => ({
  getMock: vi.fn(),
  postMock: vi.fn(),
}))

vi.mock("../src/client/dokploy-client", () => ({
  getDokployClient: () => ({ get: getMock, post: postMock }),
}))

const provider = captureTool(registerGitProviderTools)
const azure = { providerType: "azure-devops", providerId: "az1" }
const source = { sourceType: "azure-devops", owner: "Shop", repository: "web", branch: "main", providerId: "az1" }

beforeEach(() => {
  getMock.mockReset()
  postMock.mockReset()
  postMock.mockImplementation(() => IO.succeed({}))
})

describe("Azure DevOps (Dokploy v0.31.13)", () => {
  it("list shows its id and organization", async () => {
    getMock.mockReturnValueOnce(
      IO.succeed([
        {
          gitProviderId: "g1",
          name: "Azure",
          providerType: "azure-devops",
          azureDevops: { azureDevopsId: "az1", organizationUrl: "https://dev.azure.com/acme" },
        },
      ]),
    )
    const out = await provider.execute({ action: "list" })
    expect(out).toContain("providerId: az1 | gitProviderId: g1 | https://dev.azure.com/acme")
  })

  it("repositories shows the project as the owner, and q matches it", async () => {
    getMock.mockReturnValueOnce(
      IO.succeed([
        { id: "1", name: "web", project: "Shop" },
        { id: "2", name: "api", project: "Other" },
      ]),
    )
    const out = await provider.execute({ action: "repositories", ...azure, q: "shop" })
    expect(getMock).toHaveBeenCalledWith("azureDevops.getRepositories", { azureDevopsId: "az1" })
    expect(out).toContain("- owner: Shop, repository: web")
    expect(out).not.toContain("api")
  })

  it("branches sends the owner as the project", async () => {
    getMock.mockReturnValueOnce(IO.succeed([{ name: "main" }]))
    await provider.execute({ action: "branches", ...azure, owner: "Shop", repository: "web" })
    expect(getMock).toHaveBeenCalledWith("azureDevops.getBranches", {
      azureDevopsId: "az1",
      project: "Shop",
      repository: "web",
    })
  })

  it("testConnection only ever sends the stored token to the stored organization URL", async () => {
    getMock.mockReturnValueOnce(IO.succeed({ organizationUrl: "https://dev.azure.com/acme" }))
    postMock.mockReturnValueOnce(IO.succeed("Found 2 repositories"))
    const out = await provider.execute({ action: "testConnection", ...azure })
    expect(getMock).toHaveBeenCalledWith("azureDevops.one", { azureDevopsId: "az1" })
    expect(postMock).toHaveBeenCalledWith("azureDevops.testConnection", {
      azureDevopsId: "az1",
      organizationUrl: "https://dev.azure.com/acme",
    })
    expect(out).toContain("Found 2 repositories")
  })

  it("setSource maps an application's fields", async () => {
    await captureTool(registerApplicationTools).execute({
      action: "setSource",
      applicationId: "a1",
      buildPath: "/app",
      ...source,
    })
    expect(postMock).toHaveBeenCalledWith("application.update", {
      applicationId: "a1",
      sourceType: "azure-devops",
      azureDevopsProject: "Shop",
      azureDevopsRepository: "web",
      azureDevopsBranch: "main",
      azureDevopsBuildPath: "/app",
      azureDevopsId: "az1",
    })
  })

  it("setSource maps a compose service's fields, without a build path", async () => {
    await captureTool(registerComposeTools).execute({
      action: "setSource",
      composeId: "c1",
      buildPath: "/app",
      ...source,
    })
    expect(postMock).toHaveBeenCalledWith("compose.update", {
      composeId: "c1",
      sourceType: "azure-devops",
      azureDevopsProject: "Shop",
      azureDevopsRepository: "web",
      azureDevopsBranch: "main",
      azureDevopsId: "az1",
    })
  })
})
