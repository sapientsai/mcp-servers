import { IO } from "functype"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { z } from "zod"

import * as tools from "../src/tools"
import type { ToolServer } from "../src/tools/types"
import { contractProblems } from "./support/api-contract"

const { getMock, postMock } = vi.hoisted(() => ({
  getMock: vi.fn(),
  postMock: vi.fn(),
}))

vi.mock("../src/client/dokploy-client", () => ({
  getDokployClient: () => ({ get: getMock, post: postMock }),
  getOrganizationId: () => IO.succeed("org"),
}))

/**
 * Runs every action of every tool with every argument filled in, and checks each request against
 * Dokploy's spec. The per-tool specs only cover the fields they happen to send; this also catches
 * one that a list such as UPDATE_FIELDS forwards and Dokploy has since renamed, dropped or retyped.
 */

type Json = {
  type?: string
  enum?: unknown[]
  const?: unknown
  anyOf?: Json[]
  oneOf?: Json[]
  items?: Json
  minimum?: number
  properties?: Record<string, Json>
}

/** A value the tool's own schema allows. Strings are placeholders, so their format is not checked. */
function sample(schema: Json): unknown {
  if (schema.const !== undefined) return schema.const
  if (schema.enum) return schema.enum[0]
  const option = schema.anyOf?.[0] ?? schema.oneOf?.[0]
  if (option) return sample(option)
  switch (schema.type) {
    case "integer":
    case "number":
      return Math.max(schema.minimum ?? 1, 1)
    case "boolean":
      return true
    case "array":
      return [sample(schema.items ?? {})]
    case "object":
      return Object.fromEntries(Object.entries(schema.properties ?? {}).map(([key, value]) => [key, sample(value)]))
    default:
      return "x"
  }
}

// Numbers whose allowed range depends on the action, so no single schema minimum fits.
const SAMPLE_OVERRIDES: Record<string, unknown> = { timeoutMs: 60_000, bantime: 600 }

type Tool = { name: string; parameters: z.ZodType; execute: (args: Record<string, unknown>) => Promise<unknown> }

const registered: Tool[] = []
Object.values(tools).forEach((register) =>
  register({ addTool: (tool: unknown) => registered.push(tool as Tool) } as unknown as ToolServer),
)

/** One argument set per value of each enum, because some pick the endpoint (dbType, backupType, cleanType). */
function argumentSets(tool: Tool): Record<string, unknown>[] {
  const properties = (z.toJSONSchema(tool.parameters) as Json).properties ?? {}
  const all = sample({ type: "object", properties }) as Record<string, unknown>
  const base = Object.fromEntries(Object.entries(all).map(([key, value]) => [key, SAMPLE_OVERRIDES[key] ?? value]))
  return Object.entries(properties)
    .flatMap(([key, schema]) =>
      key === "action" ? [] : (schema.enum ?? []).map((value) => ({ ...base, [key]: value })),
    )
    .concat(base)
}

const actionsOf = (tool: Tool): unknown[] => (z.toJSONSchema(tool.parameters) as Json).properties?.action?.enum ?? []

const hasPlaceholder = (value: unknown): boolean => JSON.stringify(value)?.includes('"x"') ?? false

beforeEach(() => {
  getMock.mockReset()
  postMock.mockReset()
  getMock.mockImplementation(() => IO.succeed({ env: "", buildArgs: "", buildSecrets: "" }))
  postMock.mockImplementation(() => IO.succeed({}))
})

describe("every request matches Dokploy's API spec", () => {
  it.each(registered.flatMap((tool) => actionsOf(tool).map((action) => ({ name: tool.name, action, tool }))))(
    "$name $action",
    async ({ tool, action }) => {
      for (const args of argumentSets(tool)) {
        // A response the mock can't shape may fail to format; only the request matters here.
        await tool.execute({ ...args, action }).catch(() => undefined)
      }
      const sent = [
        ...getMock.mock.calls.map(([path, body]) => ["get", path, body] as const),
        ...postMock.mock.calls.map(([path, body]) => ["post", path, body] as const),
      ]
      expect(sent.length).toBeGreaterThan(0)
      const problems = sent.flatMap(([method, path, body]) =>
        contractProblems(method, path as string, body as Record<string, unknown>, hasPlaceholder),
      )
      expect([...new Set(problems)]).toEqual([])
    },
  )
})
