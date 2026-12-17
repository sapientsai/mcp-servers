import { getDokployClient } from "../../src/client/dokploy-client"
import type { ToolServer } from "../../src/tools/types"
import { contractProblems } from "./api-contract"

type CapturedTool<TArgs = Record<string, unknown>> = {
  name: string
  description: string
  parameters: unknown
  execute: (args: TArgs) => Promise<string | undefined> | string | undefined
}

/**
 * Drives a tool `register` function with a fake ToolServer and returns the
 * registered tool config (so tests can invoke `.execute(args)` directly).
 * Each spec file declares its own `vi.hoisted` mocks for `getDokployClient`.
 *
 * Every request a tool sends is also checked against Dokploy's spec, so a test can't pin a body
 * that Dokploy would reject or silently drop.
 */
export function captureTool<TArgs = Record<string, unknown>>(
  register: (server: ToolServer) => void,
): CapturedTool<TArgs> {
  let captured: CapturedTool<TArgs> | undefined
  const fakeServer = {
    addTool: (config: CapturedTool<TArgs>) => {
      captured = config
    },
  } as unknown as ToolServer
  register(fakeServer)
  if (!captured) throw new Error("register did not call server.addTool")
  const tool = captured
  return {
    ...tool,
    execute: async (args) => {
      const before = { get: callsOf("get").length, post: callsOf("post").length }
      try {
        return await tool.execute(args)
      } finally {
        assertContract([...callsOf("get").slice(before.get), ...callsOf("post").slice(before.post)])
      }
    },
  }
}

type Sent = readonly ["get" | "post", string, Record<string, unknown> | undefined]

const callsOf = (method: "get" | "post"): Sent[] => {
  const mock = (getDokployClient()[method] as unknown as { mock: { calls: [string, Record<string, unknown>?][] } }).mock
  return mock.calls.map(([path, body]) => [method, path, body])
}

const assertContract = (sent: Sent[]): void => {
  const problems = sent.flatMap(([method, path, body]) => contractProblems(method, path, body))
  if (problems.length > 0) throw new Error(`Dokploy's API spec disagrees:\n${problems.join("\n")}`)
}
