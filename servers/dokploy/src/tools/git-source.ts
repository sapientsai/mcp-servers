import { z } from "zod"

/**
 * Where an application or compose service builds from. Dokploy names each
 * provider's fields differently (gitlabBranch, giteaOwner, customGitBranch...),
 * so setSource takes one set of names and this maps them per provider.
 */
export const GIT_SOURCES = ["github", "gitlab", "bitbucket", "gitea", "azure-devops", "git"] as const
export type GitSource = (typeof GIT_SOURCES)[number]

export type GitSourceArgs = {
  repository?: string
  owner?: string
  branch?: string
  buildPath?: string
  providerId?: string
  githubId?: string
  gitlabProjectId?: number
  gitlabPathNamespace?: string
  repositorySlug?: string
  customGitUrl?: string
  customGitSSHKeyId?: string
  watchPaths?: ReadonlyArray<string>
  enableSubmodules?: boolean
  triggerType?: "push" | "tag"
}

type Field = keyof GitSourceArgs

/** The arguments setSource needs for each provider, named as the tool takes them. */
export const SOURCE_REQUIRED: Record<GitSource, ReadonlyArray<Field>> = {
  github: ["owner", "repository", "branch", "providerId"],
  gitlab: ["owner", "repository", "branch", "providerId", "gitlabProjectId", "gitlabPathNamespace"],
  bitbucket: ["owner", "repository", "branch", "providerId"],
  gitea: ["owner", "repository", "branch", "providerId"],
  "azure-devops": ["owner", "repository", "branch", "providerId"],
  git: ["customGitUrl", "branch"],
}

/** Tool argument → Dokploy field, per provider. `buildPath` only exists on applications. */
const WIRE: Record<GitSource, Partial<Record<Field, string>>> = {
  github: {
    repository: "repository",
    owner: "owner",
    branch: "branch",
    buildPath: "buildPath",
    providerId: "githubId",
  },
  gitlab: {
    repository: "gitlabRepository",
    owner: "gitlabOwner",
    branch: "gitlabBranch",
    buildPath: "gitlabBuildPath",
    providerId: "gitlabId",
    gitlabProjectId: "gitlabProjectId",
    gitlabPathNamespace: "gitlabPathNamespace",
  },
  bitbucket: {
    repository: "bitbucketRepository",
    repositorySlug: "bitbucketRepositorySlug",
    owner: "bitbucketOwner",
    branch: "bitbucketBranch",
    buildPath: "bitbucketBuildPath",
    providerId: "bitbucketId",
  },
  gitea: {
    repository: "giteaRepository",
    owner: "giteaOwner",
    branch: "giteaBranch",
    buildPath: "giteaBuildPath",
    providerId: "giteaId",
  },
  // Azure DevOps keeps repositories in a project, which takes the owner's place.
  "azure-devops": {
    repository: "azureDevopsRepository",
    owner: "azureDevopsProject",
    branch: "azureDevopsBranch",
    buildPath: "azureDevopsBuildPath",
    providerId: "azureDevopsId",
  },
  git: {
    customGitUrl: "customGitUrl",
    branch: "customGitBranch",
    buildPath: "customGitBuildPath",
    customGitSSHKeyId: "customGitSSHKeyId",
  },
}

const SHARED: ReadonlyArray<Field> = ["watchPaths", "enableSubmodules", "triggerType"]

/** setSource takes githubId as well as providerId for GitHub, since update already took githubId. */
export function withProviderId<T extends GitSourceArgs & { sourceType?: string }>(args: T): T {
  return args.sourceType === "github" && args.providerId === undefined && args.githubId !== undefined
    ? { ...args, providerId: args.githubId }
    : args
}

/**
 * The update body fields for `source`. Compose services have no build path of
 * their own (composePath covers it), so `service: "compose"` leaves it out.
 */
export function sourceFields(
  source: GitSource,
  args: GitSourceArgs,
  service: "application" | "compose",
): Record<string, unknown> {
  const mapped = Object.entries(WIRE[source]).flatMap(([from, to]) => {
    if (service === "compose" && from === "buildPath") return []
    const value = args[from as Field]
    return value === undefined ? [] : [[to, value]]
  })
  const shared = SHARED.flatMap((key) => (args[key] === undefined ? [] : [[key, args[key]]]))
  return { sourceType: source, ...Object.fromEntries([...mapped, ...shared]) }
}

/** One line naming what a source now points at, with no credentials in it. */
export function describeSource(source: GitSource, args: GitSourceArgs): string {
  return source === "git" ? `${args.customGitUrl}@${args.branch}` : `${args.owner}/${args.repository}@${args.branch}`
}

/** Zod fields shared by the application and compose tools for setSource. */
export const GIT_SOURCE_PARAMS = {
  providerId: z
    .string()
    .optional()
    .describe(
      "setSource: the provider's githubId/gitlabId/bitbucketId/giteaId/azureDevopsId, as dokploy_git_provider list shows it",
    ),
  gitlabProjectId: z
    .number()
    .int()
    .optional()
    .describe("setSource gitlab: the project's numeric id (dokploy_git_provider repositories)"),
  gitlabPathNamespace: z
    .string()
    .optional()
    .describe("setSource gitlab: the project's path, e.g. group/repo (dokploy_git_provider repositories)"),
  repositorySlug: z
    .string()
    .optional()
    .describe("setSource bitbucket: the repository slug, if it differs from its name"),
  customGitSSHKeyId: z.string().optional().describe("setSource git: SSH key for a private repo (dokploy_ssh_key)"),
  watchPaths: z.array(z.string()).optional().describe("setSource: redeploy on push only when these paths change"),
  enableSubmodules: z.boolean().optional().describe("setSource: clone submodules too"),
  triggerType: z.enum(["push", "tag"]).optional().describe("setSource github: deploy on push (default) or on tag"),
} as const
