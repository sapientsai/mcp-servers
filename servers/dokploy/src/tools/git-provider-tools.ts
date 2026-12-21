import type { IO, Wire } from "functype"
import { Match } from "functype"
import { z } from "zod"

import type { DokployClient } from "../client/dokploy-client"
import { getDokployClient } from "../client/dokploy-client"
import type { ApiError } from "../client/errors"
import { formatApiError } from "../client/errors"
import type { RequestBody } from "../generated"
import { withArgs } from "./tool-utils"
import type { ToolServer } from "./types"

const ACTIONS = ["list", "repositories", "branches", "testConnection", "remove"] as const

const PROVIDER_TYPES = ["github", "gitlab", "bitbucket", "gitea", "azure-devops"] as const
type ProviderType = (typeof PROVIDER_TYPES)[number]

type GitProviderArgs = {
  action: (typeof ACTIONS)[number]
  providerType?: ProviderType
  providerId?: string
  gitProviderId?: string
  owner?: string
  repository?: string
  gitlabProjectId?: number
  repositorySlug?: string
  q?: string
  limit?: number
}

/** The id field each provider's routes take: githubId, gitlabId... */
const ID_FIELD: Record<ProviderType, string> = {
  github: "githubId",
  gitlab: "gitlabId",
  bitbucket: "bitbucketId",
  gitea: "giteaId",
  "azure-devops": "azureDevopsId",
}

const REPOSITORIES: Record<ProviderType, string> = {
  github: "github.getGithubRepositories",
  gitlab: "gitlab.getGitlabRepositories",
  bitbucket: "bitbucket.getBitbucketRepositories",
  gitea: "gitea.getGiteaRepositories",
  "azure-devops": "azureDevops.getRepositories",
}

const TEST_CONNECTION: Record<ProviderType, string> = {
  github: "github.testConnection",
  gitlab: "gitlab.testConnection",
  bitbucket: "bitbucket.testConnection",
  gitea: "gitea.testConnection",
  "azure-devops": "azureDevops.testConnection",
}

/** Branch routes name the repository differently: gitea takes repositoryName, GitLab also the project id. */
function branchRequest(
  type: ProviderType,
  args: GitProviderArgs,
): { path: string; params: Record<string, string | number> } {
  const id = { [ID_FIELD[type]]: args.providerId! }
  return Match(type)
    .case("github", () => ({
      path: "github.getGithubBranches",
      params: { owner: args.owner!, repo: args.repository!, ...id },
    }))
    .case("gitlab", () => ({
      path: "gitlab.getGitlabBranches",
      params: {
        owner: args.owner!,
        repo: args.repository!,
        ...id,
        id: args.gitlabProjectId!,
      },
    }))
    .case("bitbucket", () => ({
      path: "bitbucket.getBitbucketBranches",
      // Bitbucket's API takes the slug, which differs from the name when it has spaces or capitals.
      params: { owner: args.owner!, repo: args.repositorySlug ?? args.repository!, ...id },
    }))
    .case("gitea", () => ({
      path: "gitea.getGiteaBranches",
      params: { owner: args.owner!, repositoryName: args.repository!, ...id },
    }))
    .case("azure-devops", () => ({
      path: "azureDevops.getBranches",
      params: { project: args.owner!, repository: args.repository!, ...id },
    }))
    .exhaustive()
}

/**
 * gitProvider.getAll. Dokploy strips the tokens and keys from this route; only
 * ids, names, URLs and whether each one is set up come back.
 */
type ProviderRecord = Wire<{
  gitProviderId: string
  name?: string
  providerType?: string
  sharedWithOrganization?: boolean
  isOwner?: boolean
  github?: { githubId: string; githubAppName?: string | null; githubUrl?: string; isConfigured?: boolean } | null
  gitlab?: { gitlabId: string; gitlabUrl?: string; isConfigured?: boolean } | null
  bitbucket?: { bitbucketId: string; bitbucketUsername?: string | null; isDeprecated?: boolean } | null
  gitea?: { giteaId: string; giteaUrl?: string; isConfigured?: boolean } | null
  azureDevops?: { azureDevopsId: string; organizationUrl?: string } | null
}>

type Listed<T> = Wire<ReadonlyArray<T> | null>

/** The parts that are set, each after a " | " or ", " separator. */
const present = (...parts: ReadonlyArray<string | false | undefined | null>): ReadonlyArray<string> =>
  parts.filter((part): part is string => Boolean(part))

function formatProviders(providers: Listed<ProviderRecord>): string {
  if (!providers || providers.length === 0) return "No git providers set up. Add one in Dokploy under Settings → Git."
  const lines = providers.map((p) => {
    const detail = p.github
      ? { id: p.github.githubId, where: p.github.githubUrl, ready: p.github.isConfigured }
      : p.gitlab
        ? { id: p.gitlab.gitlabId, where: p.gitlab.gitlabUrl, ready: p.gitlab.isConfigured }
        : p.gitea
          ? { id: p.gitea.giteaId, where: p.gitea.giteaUrl, ready: p.gitea.isConfigured }
          : p.azureDevops
            ? { id: p.azureDevops.azureDevopsId, where: p.azureDevops.organizationUrl, ready: undefined }
            : { id: p.bitbucket?.bitbucketId, where: p.bitbucket?.bitbucketUsername ?? undefined, ready: undefined }
    const notes = present(
      detail.where,
      p.sharedWithOrganization && "shared",
      detail.ready === false && "not set up",
      p.bitbucket?.isDeprecated && "uses a deprecated app password",
    )
    return `- **${p.name ?? p.gitProviderId}** (${p.providerType ?? "?"}) providerId: ${detail.id ?? "?"} | gitProviderId: ${p.gitProviderId}${notes.map((n) => ` | ${n}`).join("")}`
  })
  return `# Git providers (${providers.length})\n\n${lines.join("\n")}\n\nsetSource takes providerId; remove takes gitProviderId.`
}

type Repository = {
  id?: number | string
  name?: string
  full_name?: string
  url?: string
  html_url?: string
  slug?: string
  default_branch?: string
  private?: boolean
  owner?: { username?: string; login?: string }
  /** Azure DevOps, which has no owner. */
  project?: string
}

function formatRepositories(type: ProviderType, repos: Listed<Repository>, args: GitProviderArgs): string {
  const all = repos ?? []
  const q = args.q?.toLowerCase()
  const matches = q
    ? all.filter((r) => [r.name, r.full_name, r.url, r.project].some((x) => x?.toLowerCase().includes(q)))
    : all
  if (matches.length === 0)
    return all.length === 0 ? "The provider returned no repositories." : "No repositories match."
  const limit = args.limit ?? 100
  const lines = matches.slice(0, limit).map((r) => {
    const owner = r.owner?.username ?? r.owner?.login ?? r.project ?? "?"
    const extra = present(
      type === "gitlab" && `gitlabProjectId: ${r.id}, gitlabPathNamespace: ${r.url}`,
      type === "bitbucket" && r.slug && `repositorySlug: ${r.slug}`,
      r.default_branch && `default branch: ${r.default_branch}`,
      r.private && "private",
    )
    return `- owner: ${owner}, repository: ${r.name}${extra.length ? ` (${extra.join(", ")})` : ""}`
  })
  const more = matches.length > limit ? `\n\n(showing ${limit} of ${matches.length}; narrow with q or raise limit)` : ""
  return `# Repositories (${matches.length})\n\n${lines.join("\n")}${more}`
}

type Branch = { name?: string }

function formatBranches(branches: Listed<Branch>, args: GitProviderArgs): string {
  const names = (branches ?? []).flatMap((b) => (b.name ? [b.name] : []))
  if (names.length === 0) return `No branches found for ${args.owner}/${args.repository}.`
  return `# Branches of ${args.owner}/${args.repository} (${names.length})\n\n${names.map((n) => `- ${n}`).join("\n")}`
}

export function buildGitProviderProgram(
  client: Pick<DokployClient, "get" | "post">,
  args: GitProviderArgs,
): IO<never, ApiError, string> {
  return Match(args.action)
    .case("list", () => client.get<Listed<ProviderRecord>>("gitProvider.getAll").map(formatProviders))
    .case("repositories", () =>
      withArgs(args, ["providerType", "providerId"], () => {
        const type = args.providerType!
        return client
          .get<Listed<Repository>>(REPOSITORIES[type], { [ID_FIELD[type]]: args.providerId! })
          .map((repos) => formatRepositories(type, repos, args))
      }),
    )
    .case("branches", () =>
      // Dokploy answers GitLab with no branches at all when the project id is missing.
      withArgs(
        args,
        [
          "providerType",
          "providerId",
          "owner",
          "repository",
          ...(args.providerType === "gitlab" ? (["gitlabProjectId"] as const) : []),
        ],
        () => {
          const { path, params } = branchRequest(args.providerType!, args)
          return client.get<Listed<Branch>>(path, params).map((branches) => formatBranches(branches, args))
        },
      ),
    )
    .case("testConnection", () =>
      withArgs(args, ["providerType", "providerId"], () => {
        const type = args.providerType!
        const id = { [ID_FIELD[type]]: args.providerId! }
        const test = (body: Record<string, string>) => client.post<Wire<string | null>>(TEST_CONNECTION[type], body)
        // Azure's route wants the organization URL too and sends it the stored token, so only the stored URL will do.
        const tested =
          type === "azure-devops"
            ? client
                .get<{ organizationUrl: string }>("azureDevops.one", id)
                .flatMap(({ organizationUrl }) => test({ ...id, organizationUrl }))
            : test(id)
        return tested.map((result) => `Connection to ${type} provider ${args.providerId} works. ${result ?? ""}`.trim())
      }),
    )
    .case("remove", () =>
      withArgs(args, ["gitProviderId"], () =>
        client
          .post<unknown>("gitProvider.remove", {
            gitProviderId: args.gitProviderId!,
          } satisfies RequestBody<"gitProvider-remove">)
          .map(() => `Git provider ${args.gitProviderId} removed.`),
      ),
    )
    .exhaustive()
}

export function registerGitProviderTools(server: ToolServer) {
  server.addTool({
    name: "dokploy_git_provider",
    description:
      "Git providers (GitHub, GitLab, Bitbucket, Gitea, Azure DevOps) connected to Dokploy, for pointing a service at a repo with setSource on dokploy_application or dokploy_compose. Connecting a new provider is done in Dokploy's UI. list: no params — names, providerId and gitProviderId; never tokens. repositories: providerType+providerId, q? (filter by name), limit? (default 100) — owner and repository for setSource, plus gitlabProjectId/gitlabPathNamespace for GitLab and repositorySlug for Bitbucket (on Azure DevOps the owner is the project). branches: providerType+providerId+owner+repository, plus gitlabProjectId for GitLab and repositorySlug? for Bitbucket. testConnection: providerType+providerId (Azure DevOps: only with the API key of the provider's owner or an admin, or Dokploy answers that a token is required). remove: gitProviderId — services using it can no longer pull from it.",
    parameters: z.object({
      action: z.enum(ACTIONS),
      providerType: z.enum(PROVIDER_TYPES).optional(),
      providerId: z.string().optional().describe("githubId/gitlabId/bitbucketId/giteaId/azureDevopsId, from list"),
      gitProviderId: z.string().optional().describe("remove: from list"),
      owner: z.string().optional().describe("branches: repository owner, from repositories"),
      repository: z.string().optional().describe("branches: repository name, from repositories"),
      gitlabProjectId: z.number().int().optional().describe("branches on GitLab: the project id, from repositories"),
      repositorySlug: z.string().optional().describe("branches on Bitbucket: the slug, from repositories"),
      q: z.string().optional().describe("repositories: only names containing this"),
      limit: z.number().int().min(1).max(1000).optional().describe("repositories: max lines (default 100)"),
    }),
    execute: async (args) => {
      const either = await buildGitProviderProgram(getDokployClient(), args).run()
      if (either.isRight()) return either.value
      // eslint-disable-next-line functype/prefer-either -- intentional boundary throw for SomaMCP error classification.
      throw new Error(formatApiError(either.value))
    },
  })
}
