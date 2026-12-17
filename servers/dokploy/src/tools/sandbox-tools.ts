import type { Wire } from "functype"
import { IO, Match } from "functype"
import { z } from "zod"

import type { DokployClient } from "../client/dokploy-client"
import { getDokployClient } from "../client/dokploy-client"
import type { ApiError } from "../client/errors"
import { formatApiError, ValidationError } from "../client/errors"
import type { RequestBody } from "../generated"
import { capText, jsonSection, pickDefined, withArgs } from "./tool-utils"
import type { ToolServer } from "./types"

const ACTIONS = [
  "templates",
  "list",
  "get",
  "create",
  "exec",
  "listFiles",
  "readFile",
  "writeFile",
  "setTimeout",
  "kill",
  "remove",
] as const

const ENCODINGS = ["utf8", "base64"] as const

const CREATE_FIELDS = [
  "name",
  "template",
  "image",
  "serverId",
  "cpu",
  "memoryMb",
  "pidsLimit",
  "timeoutMs",
  "maxLifetimeMs",
  "networkMode",
  "envVars",
  "workdir",
  "runtime",
] as const

type SandboxArgs = {
  action: (typeof ACTIONS)[number]
  sandboxId?: string
  name?: string
  template?: string
  image?: string
  serverId?: string
  cpu?: number
  memoryMb?: number
  pidsLimit?: number
  timeoutMs?: number
  maxLifetimeMs?: number
  networkMode?: "isolated" | "internet"
  envVars?: string
  workdir?: string
  runtime?: string
  cmd?: string
  cwd?: string
  env?: Record<string, string>
  path?: string
  content?: string
  encoding?: (typeof ENCODINGS)[number]
  mode?: number
}

type ExecResult = Wire<{
  stdout?: string
  stderr?: string
  exitCode?: number | null
  timedOut?: boolean
  truncated?: boolean
}>

function formatExec(result: ExecResult): string {
  const timedOut = result.timedOut ? " (timed out)" : ""
  const truncated = result.truncated ? " (output truncated by Dokploy)" : ""
  const heading = `Exit code: ${result.exitCode ?? "none"}${timedOut}${truncated}`
  return [
    heading,
    ...(result.stdout ? [`--- stdout ---\n${capText(result.stdout)}`] : []),
    ...(result.stderr ? [`--- stderr ---\n${capText(result.stderr)}`] : []),
  ].join("\n\n")
}

export function buildSandboxProgram(
  client: Pick<DokployClient, "get" | "post">,
  args: SandboxArgs,
): IO<never, ApiError, string> {
  return Match(args.action)
    .case("templates", () =>
      client
        .get<unknown>("sandbox.templates")
        .map((templates) => jsonSection("Sandbox Templates", templates, "No sandbox templates returned.")),
    )
    .case("list", () =>
      client
        .get<unknown>("sandbox.list", args.serverId ? { serverId: args.serverId } : undefined)
        .map((sandboxes) => jsonSection("Sandboxes", sandboxes, "No sandboxes found.")),
    )
    .case("get", () =>
      withArgs(args, ["sandboxId"], () =>
        client
          .get<unknown>("sandbox.one", { sandboxId: args.sandboxId! })
          .map((sandbox) => jsonSection("Sandbox", sandbox, `Sandbox ${args.sandboxId} not found.`)),
      ),
    )
    .case("create", () =>
      args.template || args.image
        ? client
            .post<unknown>("sandbox.create", pickDefined(args, CREATE_FIELDS))
            .map((sandbox) => jsonSection("Sandbox Created", sandbox, "Dokploy returned no sandbox."))
        : IO.fail<ApiError>(ValidationError("create requires template or image")),
    )
    .case("exec", () =>
      withArgs(args, ["sandboxId", "cmd"], () =>
        client
          .post<ExecResult>("sandbox.exec", {
            sandboxId: args.sandboxId!,
            cmd: args.cmd!,
            ...pickDefined(args, ["cwd", "env", "timeoutMs"]),
          } satisfies RequestBody<"sandbox-exec">)
          .map(formatExec),
      ),
    )
    .case("listFiles", () =>
      withArgs(args, ["sandboxId"], () =>
        client
          .get<unknown>("sandbox.listFiles", { sandboxId: args.sandboxId!, ...(args.path && { path: args.path }) })
          .map((files) => jsonSection(`Files in ${args.path ?? "the working directory"}`, files, "(empty directory)")),
      ),
    )
    .case("readFile", () =>
      withArgs(args, ["sandboxId", "path"], () =>
        client
          .get<{ content?: string }>("sandbox.readFile", {
            sandboxId: args.sandboxId!,
            path: args.path!,
            ...(args.encoding && { encoding: args.encoding }),
          })
          .map((file) => (file.content ? capText(file.content) : "(empty file)")),
      ),
    )
    .case("writeFile", () =>
      // Not withArgs for content: an empty string is a valid file.
      args.content === undefined
        ? IO.fail<ApiError>(ValidationError("writeFile requires content"))
        : withArgs(args, ["sandboxId", "path"], () =>
            client
              .post<unknown>("sandbox.writeFile", {
                sandboxId: args.sandboxId!,
                path: args.path!,
                content: args.content!,
                ...pickDefined(args, ["encoding", "mode"]),
              } satisfies RequestBody<"sandbox-writeFile">)
              .map(() => `Wrote ${args.path} in sandbox ${args.sandboxId}.`),
          ),
    )
    .case("setTimeout", () =>
      withArgs(args, ["sandboxId", "timeoutMs"], () =>
        client
          .post<unknown>("sandbox.setTimeout", {
            sandboxId: args.sandboxId!,
            timeoutMs: args.timeoutMs!,
          } satisfies RequestBody<"sandbox-setTimeout">)
          .map((sandbox) => jsonSection("Sandbox", sandbox, `Sandbox ${args.sandboxId} is no longer running.`)),
      ),
    )
    .case("kill", () =>
      withArgs(args, ["sandboxId"], () =>
        client
          .post<unknown>("sandbox.kill", { sandboxId: args.sandboxId! } satisfies RequestBody<"sandbox-kill">)
          .map(() => `Sandbox ${args.sandboxId} stopped. Its files are gone; remove deletes its record.`),
      ),
    )
    .case("remove", () =>
      withArgs(args, ["sandboxId"], () =>
        client
          .post<unknown>("sandbox.remove", { sandboxId: args.sandboxId! } satisfies RequestBody<"sandbox-remove">)
          .map(() => `Sandbox ${args.sandboxId} removed.`),
      ),
    )
    .exhaustive()
}

export function registerSandboxTools(server: ToolServer) {
  server.addTool({
    name: "dokploy_sandbox",
    description:
      "Short-lived containers for running code, with their own files and limits (Dokploy v0.31.12+). templates: the built-in images. list: serverId?. get: sandboxId. create: template or image, name?, serverId?, cpu?, memoryMb?, pidsLimit?, timeoutMs? (idle limit, default 5 min), maxLifetimeMs? (default and max 24 h), networkMode? (isolated by default; internet allows outbound access, needed to install packages), envVars? (KEY=VALUE per line), workdir?, runtime?. exec: sandboxId+cmd (shell command), cwd?, env?, timeoutMs? (1 s-10 min, default 60 s) — returns exit code, stdout and stderr. listFiles: sandboxId, path?. readFile: sandboxId+path, encoding? (output cut at 100k chars). writeFile: sandboxId+path+content, encoding?, mode?. setTimeout: sandboxId+timeoutMs. kill: sandboxId — stops it. remove: sandboxId — deletes it. Paths are absolute.",
    parameters: z.object({
      action: z.enum(ACTIONS),
      sandboxId: z.string().optional(),
      name: z.string().max(64).optional(),
      template: z.string().optional().describe("A name from templates, e.g. python or node"),
      image: z.string().optional().describe("Any Docker image, instead of template"),
      serverId: z.string().optional(),
      cpu: z.number().min(0.1).max(64).optional().describe("Cores, default 1"),
      memoryMb: z.number().int().min(64).optional().describe("Default 512"),
      pidsLimit: z.number().int().min(16).optional(),
      timeoutMs: z.number().int().min(1000).optional().describe("create/setTimeout: at least 10000"),
      maxLifetimeMs: z.number().int().min(60_000).optional(),
      networkMode: z.enum(["isolated", "internet"]).optional(),
      envVars: z.string().optional().describe("create: KEY=VALUE per line"),
      workdir: z.string().optional(),
      runtime: z.string().optional().describe("Docker runtime, e.g. runsc"),
      cmd: z.string().optional(),
      cwd: z.string().optional(),
      env: z.record(z.string(), z.string()).optional().describe("exec: extra variables for this command"),
      path: z.string().optional(),
      content: z.string().optional(),
      encoding: z.enum(ENCODINGS).optional(),
      mode: z.number().int().optional().describe("File mode as a decimal number, e.g. 493 for 0755"),
    }),
    execute: async (args) => {
      const either = await buildSandboxProgram(getDokployClient(), args).run()
      if (either.isRight()) return either.value
      // eslint-disable-next-line functype/prefer-either -- intentional boundary throw for SomaMCP error classification.
      throw new Error(formatApiError(either.value))
    },
  })
}
