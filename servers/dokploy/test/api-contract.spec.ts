import { IO } from "functype"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { z } from "zod"

import * as tools from "../src/tools"
import type { ToolServer } from "../src/tools/types"
import type { JsonSchema, Method } from "./support/api-contract"
import { contractProblems, routerFields } from "./support/api-contract"

const { getMock, postMock } = vi.hoisted(() => ({
  getMock: vi.fn(),
  postMock: vi.fn(),
}))

vi.mock("../src/client/dokploy-client", () => ({
  getDokployClient: () => ({ get: getMock, post: postMock }),
  getOrganizationId: () => IO.succeed("org"),
}))

/**
 * Runs every action of every tool with every argument filled in, then again leaving each argument
 * out in turn, and checks each request against Dokploy's spec. The per-tool specs only cover the
 * fields they happen to send; this also catches one that a list such as UPDATE_FIELDS forwards and
 * Dokploy has since renamed, dropped or retyped, and a whole-record save that leaves a field out.
 *
 * Not covered: a path taken only when several arguments are missing together, and a string whose
 * format or enum changed, because the strings here are stand-ins.
 */

// Numbers whose allowed range depends on the action, so no single schema minimum fits.
const SAMPLE_OVERRIDES: Record<string, unknown> = { timeoutMs: 60_000, bantime: 600 }

/** A value the schema allows. Strings are stand-ins, so only their type means anything. */
function sample(schema: JsonSchema): unknown {
  if (schema.const !== undefined) return schema.const
  if (schema.enum) return schema.enum[0]
  const option = schema.anyOf?.[0] ?? schema.oneOf?.[0]
  if (option) return sample(option)
  switch ([schema.type].flat()[0]) {
    case "integer":
    case "number":
      return Math.max(schema.minimum ?? 1, 1)
    case "boolean":
      return true
    case "array":
      return [sample(schema.items ?? {})]
    case "object":
      return sampleAll(schema.properties ?? {})
    default:
      return "x"
  }
}

const sampleAll = (properties: Readonly<Record<string, JsonSchema>>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(properties).map(([key, schema]) => [key, SAMPLE_OVERRIDES[key] ?? sample(schema)]))

type Tool = { name: string; parameters: z.ZodType; execute: (args: Record<string, unknown>) => Promise<unknown> }

const registered: Tool[] = []
Object.values(tools).forEach((register) =>
  register({ addTool: (tool: unknown) => registered.push(tool as Tool) } as unknown as ToolServer),
)

const schemaOf = (tool: Tool): JsonSchema => z.toJSONSchema(tool.parameters) as JsonSchema

const propertiesOf = (tool: Tool): Readonly<Record<string, JsonSchema>> => schemaOf(tool).properties ?? {}

type ArgumentSet = { readonly args: Record<string, unknown>; readonly complete: boolean }

/**
 * One set per value of each enum, because some pick the endpoint (dbType, backupType, cleanType),
 * and for each of those one more set per optional argument, without it.
 */
function argumentSets(tool: Tool): ArgumentSet[] {
  const { action: _action, ...properties } = propertiesOf(tool)
  const base = sampleAll(properties)
  const optional = Object.keys(properties).filter((key) => !schemaOf(tool).required?.includes(key))
  const perEnum = Object.entries(properties).flatMap(([key, schema]) =>
    (schema.enum ?? []).map((value) => ({ ...base, [key]: value })),
  )
  return [base, ...perEnum].flatMap((args) => [
    { args, complete: true },
    ...optional.map((left) => ({
      args: Object.fromEntries(Object.entries(args).filter(([key]) => key !== left)),
      complete: false,
    })),
  ])
}

type Request = { method: Method; path: string; body: Record<string, unknown>; complete: boolean }

/** Runs one action with one argument set and returns the requests it sent. */
async function requestsOf(tool: Tool, action: unknown, { args, complete }: ArgumentSet): Promise<Request[]> {
  getMock.mockClear()
  postMock.mockClear()
  // A response the mock can't shape may fail to format; only the request matters here.
  await tool.execute({ ...args, action }).catch(() => undefined)
  const callsOf = (method: Method, mock: typeof getMock) =>
    mock.mock.calls.map(([path, body]) => ({
      method,
      path: path as string,
      body: body as Record<string, unknown>,
      complete,
    }))
  return [...callsOf("get", getMock), ...callsOf("post", postMock)]
}

beforeEach(() => {
  getMock.mockReset()
  postMock.mockReset()
  getMock.mockImplementation((path: string) => IO.succeed({ env: "", ...sampleAll(routerFields(path.split(".")[0])) }))
  postMock.mockImplementation(() => IO.succeed({}))
})

const cases = registered.flatMap((tool) =>
  (propertiesOf(tool).action?.enum ?? []).map((action) => ({ name: tool.name, action, tool })),
)

describe("every request matches Dokploy's API spec", () => {
  it.each(cases)("$name $action", async ({ tool, action }) => {
    const sent: Request[] = []
    for (const set of argumentSets(tool)) sent.push(...(await requestsOf(tool, action, set)))
    expect(sent.length).toBeGreaterThan(0)

    const distinct = [...new Map(sent.map((request) => [JSON.stringify(request), request])).values()]
    const problems = distinct.flatMap(({ method, path, body, complete }) =>
      contractProblems(method, path, body, { anyText: true, complete }),
    )
    expect([...new Set(problems)]).toEqual([])
  })
})
