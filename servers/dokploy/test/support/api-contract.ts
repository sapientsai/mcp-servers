import { readFileSync } from "node:fs"
import { resolve } from "node:path"

import { z } from "zod"

/**
 * Checks requests against Dokploy's own OpenAPI spec (openapi.json).
 *
 * The tools build most bodies as Record<string, unknown>, so the compiler can't see a field
 * Dokploy renamed, dropped or retyped. Dokploy discards unknown fields without an error and
 * answers 400 to a wrong type, so either mistake only shows up against a live server.
 */

export type JsonSchema = {
  readonly type?: string | readonly string[]
  readonly enum?: readonly unknown[]
  readonly const?: unknown
  readonly anyOf?: readonly JsonSchema[]
  readonly oneOf?: readonly JsonSchema[]
  readonly items?: JsonSchema
  readonly minimum?: number
  readonly properties?: Readonly<Record<string, JsonSchema>>
  readonly required?: readonly string[]
  readonly additionalProperties?: unknown
  readonly default?: unknown
}
type Operation = {
  readonly parameters?: ReadonlyArray<{
    readonly name: string
    readonly required?: boolean
    readonly schema: JsonSchema
  }>
  readonly requestBody?: { readonly content: Readonly<Record<string, { readonly schema: JsonSchema }>> }
}
export type Method = "get" | "post"

const spec = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../openapi.json"), "utf-8")) as {
  paths: Record<string, Partial<Record<Method, Operation>>>
}

type Fields = { readonly properties: Readonly<Record<string, JsonSchema>>; readonly required: readonly string[] }

const fieldsOf = (method: Method, operation: Operation): Fields => {
  if (method === "get") {
    const parameters = operation.parameters ?? []
    return {
      properties: Object.fromEntries(parameters.map((p) => [p.name, p.schema])),
      required: parameters.filter((p) => p.required).map((p) => p.name),
    }
  }
  const schema = operation.requestBody?.content["application/json"]?.schema
  return { properties: schema?.properties ?? {}, required: schema?.required ?? [] }
}

/** Every field any POST of one router takes, e.g. all of `backup.*`: a stand-in for its stored record. */
export const routerFields = (router: string): Readonly<Record<string, JsonSchema>> =>
  Object.assign(
    {},
    ...Object.entries(spec.paths)
      .filter(([path, operations]) => path.startsWith(`/${router}.`) && operations.post !== undefined)
      .map(([, operations]) => fieldsOf("post", operations.post!).properties),
  ) as Record<string, JsonSchema>

const isText = (schema: JsonSchema): boolean => [schema.type].flat().includes("string")

/**
 * Closes objects to unknown keys, at every depth, so a renamed nested field is caught too.
 * With `anyText`, a string field takes any string: the caller is sending stand-ins such as "x",
 * so its type is checked but not its format or enum.
 */
function tighten(schema: JsonSchema, anyText: boolean): JsonSchema {
  if (anyText && isText(schema) && schema.const === undefined) return { type: schema.type }
  return {
    ...schema,
    ...(schema.anyOf && { anyOf: schema.anyOf.map((s) => tighten(s, anyText)) }),
    ...(schema.oneOf && { oneOf: schema.oneOf.map((s) => tighten(s, anyText)) }),
    ...(schema.items && { items: tighten(schema.items, anyText) }),
    ...(schema.properties && {
      properties: Object.fromEntries(Object.entries(schema.properties).map(([k, s]) => [k, tighten(s, anyText)])),
      additionalProperties: schema.additionalProperties ?? false,
    }),
  }
}

const matches = (schema: JsonSchema, value: unknown): boolean =>
  z.fromJSONSchema(schema as Parameters<typeof z.fromJSONSchema>[0]).safeParse(value).success

// Everything in a query string is text, and Dokploy converts it, so "50" is a fine number there.
const accepts = (method: Method, schema: JsonSchema, value: unknown): boolean =>
  matches(schema, value) ||
  (method === "get" && typeof value === "string" && value.trim() !== "" && matches(schema, Number(value)))

/**
 * A required field that takes null. Dokploy wants it said out loud, and a caller can't guess that,
 * so the tool has to send it. A missing field with no null is the caller's mistake, and Dokploy's
 * own error names it.
 */
const mustSendNull = (schema: JsonSchema): boolean => matches(schema, null)

export type ContractOptions = {
  readonly anyText?: boolean
  /** The tool was given every argument, so any required field it leaves out is its own doing. */
  readonly complete?: boolean
}

/** What is wrong with a request, or an empty list. */
export function contractProblems(
  method: Method,
  path: string,
  sent: Record<string, unknown> = {},
  { anyText = false, complete = false }: ContractOptions = {},
): string[] {
  const operation = spec.paths[`/${path}`]?.[method]
  if (operation === undefined) return [`${method.toUpperCase()} ${path} is not in Dokploy's spec`]
  const { properties, required } = fieldsOf(method, operation)
  const wrong = Object.entries(sent)
    .filter(([, value]) => value !== undefined)
    .flatMap(([name, value]) => {
      const schema = properties[name]
      if (schema === undefined) return [`${path}: Dokploy has no field "${name}"`]
      return accepts(method, tighten(schema, anyText), value)
        ? []
        : [`${path}: "${name}" does not accept ${JSON.stringify(value)} (${JSON.stringify(schema)})`]
    })
  const unsent = required
    .filter((name) => sent[name] === undefined && (complete || mustSendNull(properties[name])))
    .map((name) => `${path}: Dokploy requires "${name}"${mustSendNull(properties[name]) ? ", even as null" : ""}`)
  // On an update, a default Dokploy fills in overwrites the stored value.
  const reset = Object.entries(path.endsWith(".update") ? properties : {})
    .filter(([name, schema]) => sent[name] === undefined && schema.default !== undefined && !required.includes(name))
    .map(([name, schema]) => `${path}: leaving out "${name}" resets it to ${JSON.stringify(schema.default)}`)
  return [...wrong, ...unsent, ...reset]
}
