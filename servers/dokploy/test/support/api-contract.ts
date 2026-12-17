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

type JsonSchema = {
  readonly properties?: Record<string, unknown>
  readonly additionalProperties?: unknown
}
type Operation = {
  readonly parameters?: ReadonlyArray<{ readonly name: string; readonly schema: unknown }>
  readonly requestBody?: { readonly content: Record<string, { readonly schema: JsonSchema }> }
}
type Method = "get" | "post"

const spec = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../openapi.json"), "utf-8")) as {
  paths: Record<string, Partial<Record<Method, Operation>>>
}

const fieldsOf = (method: Method, operation: Operation): Record<string, unknown> =>
  method === "get"
    ? Object.fromEntries((operation.parameters ?? []).map((p) => [p.name, p.schema]))
    : (operation.requestBody?.content["application/json"]?.schema.properties ?? {})

const matches = (schema: unknown, value: unknown): boolean =>
  z.fromJSONSchema(schema as Parameters<typeof z.fromJSONSchema>[0]).safeParse(value).success

// Everything in a query string is text, and Dokploy converts it, so "50" is a fine number there.
const accepts = (method: Method, schema: unknown, value: unknown): boolean =>
  matches(schema, value) ||
  (method === "get" && typeof value === "string" && value.trim() !== "" && matches(schema, Number(value)))

/**
 * What is wrong with a request, or an empty list. Missing required fields are the caller's to test.
 * `skipValue` names values whose content is a stand-in, so only the field's existence is checked.
 */
export function contractProblems(
  method: Method,
  path: string,
  sent: Record<string, unknown> = {},
  skipValue: (value: unknown) => boolean = () => false,
): string[] {
  const operation = spec.paths[`/${path}`]?.[method]
  if (operation === undefined) return [`${method.toUpperCase()} ${path} is not in Dokploy's spec`]
  const fields = fieldsOf(method, operation)
  return Object.entries(sent)
    .filter(([, value]) => value !== undefined)
    .flatMap(([name, value]) => {
      if (!(name in fields)) return [`${path}: Dokploy has no field "${name}"`]
      return skipValue(value) || accepts(method, fields[name], value)
        ? []
        : [`${path}: "${name}" does not accept ${JSON.stringify(value)} (${JSON.stringify(fields[name])})`]
    })
}
