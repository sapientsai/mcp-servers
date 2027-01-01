import type { Either } from "functype"
import { Left, tryCatchAsync } from "functype"

import { USER_AGENT } from "../version"
import { safeBody } from "./body"
import { getCollection } from "./collections"
import type { OuraError } from "./error"
import type { OuraDataParams } from "./params"
import type { TokenProvider } from "./token"

const V2 = "https://api.ouraring.com/v2"
export const OURA_API_BASE = `${V2}/usercollection`
/** Oura's demo data. */
export const OURA_SANDBOX_BASE = `${V2}/sandbox/usercollection`

/** Where requests go: {@link OURA_API_BASE}, or the sandbox. */
export type OuraApi = { readonly apiBase: string }

export type FetchLike = typeof fetch

export type RequestDeps = {
  readonly fetchFn?: FetchLike
  /** Injectable clock so default date ranges are deterministic in tests. */
  readonly now?: Date
}

const DAY_MS = 24 * 60 * 60 * 1000

const errMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e))

const fmtDate = (d: Date): string => d.toISOString().slice(0, 10)

/** A date that isn't on the calendar, such as 2026-13-01, is left for Oura to refuse. */
const shiftDate = (date: string, days: number): string => {
  const at = Date.parse(date)
  return Number.isNaN(at) ? date : fmtDate(new Date(at + days * DAY_MS))
}

const httpMessage = (status: number, detail: unknown, rejected: string): string => {
  const suffix = detail !== undefined && detail !== null ? ` ${JSON.stringify(detail)}` : ""
  switch (status) {
    case 400:
      return `Oura rejected the request as invalid (400).${suffix}`
    case 401:
      return `${rejected}${suffix}`
    case 403:
      return `Oura denied access (403). The token may lack the required scope for this collection.${suffix}`
    case 404:
      return `Oura returned not found (404). The document_id may be wrong or unavailable.${suffix}`
    case 422:
      return `Oura could not process the parameters (422).${suffix}`
    case 429:
      return `Oura rate limit exceeded (429). Wait and retry with a narrower date range.${suffix}`
    default:
      return `Oura request failed with HTTP ${status}.${suffix}`
  }
}

/** Build the fully-qualified Oura request URL for the given (already-validated) params. */
export const buildUrl = (api: OuraApi, params: OuraDataParams, now: Date): string => {
  const descriptor = getCollection(params.collection).orThrow(
    () => new Error(`Unknown collection "${params.collection}"`),
  )

  const base = `${api.apiBase}/${descriptor.name}`

  if (descriptor.kind === "singleton") return base
  if (params.document_id) return `${base}/${encodeURIComponent(params.document_id)}`

  const q = new URLSearchParams()

  if (descriptor.kind === "daily") {
    const today = fmtDate(now)
    const unbounded = params.start_date === undefined && params.end_date === undefined
    // Both ends count, so seven days start six days ago.
    const start = unbounded ? shiftDate(today, -6) : params.start_date
    const end = unbounded ? today : params.end_date
    if (start !== undefined) q.set("start_date", start)
    if (end !== undefined) q.set("end_date", descriptor.endDateExclusive === true ? shiftDate(end, 1) : end)
  } else if (descriptor.kind === "datetime") {
    if (params.start_datetime === undefined && params.end_datetime === undefined && !params.latest) {
      q.set("start_datetime", new Date(now.getTime() - DAY_MS).toISOString())
      q.set("end_datetime", now.toISOString())
    } else {
      if (params.start_datetime !== undefined) q.set("start_datetime", params.start_datetime)
      if (params.end_datetime !== undefined) q.set("end_datetime", params.end_datetime)
    }
    if (params.latest) q.set("latest", "true")
  }

  if (params.next_token !== undefined) q.set("next_token", params.next_token)
  if (params.fields !== undefined) q.set("fields", params.fields)

  const qs = q.toString()
  return qs ? `${base}?${qs}` : base
}

/**
 * Perform an Oura API request and return the parsed JSON as `Right`, or a classified
 * {@link OuraError} as `Left`. Never throws for network/HTTP/parse failures.
 */
export const requestOura = async (
  api: OuraApi,
  params: OuraDataParams,
  provider: TokenProvider,
  deps: RequestDeps = {},
): Promise<Either<OuraError, unknown>> => {
  const doFetch = deps.fetchFn ?? fetch
  const now = deps.now ?? new Date()
  const url = buildUrl(api, params, now)

  const attempt = (token: string): Promise<Either<OuraError, Response>> =>
    tryCatchAsync<OuraError, Response>(
      () =>
        doFetch(url, {
          headers: { Authorization: `Bearer ${token}`, Accept: "application/json", "User-Agent": USER_AGENT },
        }),
      (e) => ({ kind: "network", message: `Network request to Oura failed: ${errMessage(e)}` }),
    )

  const send = async (): Promise<Either<OuraError, Response>> => (await provider.getToken()).flatMapAsync(attempt)

  // A renewable token can expire between refresh and use; refresh once and retry on 401.
  const first = await send()
  const expired = provider.renewable && first.exists((res) => res.status === 401)
  if (expired) provider.invalidate()
  const fetched = expired ? await send() : first

  return fetched.flatMapAsync(async (res) => {
    if (!res.ok) {
      const detail = await safeBody(res)
      return Left<OuraError, unknown>({
        kind: "http",
        status: res.status,
        message: httpMessage(res.status, detail, provider.rejected),
        detail,
      })
    }
    return tryCatchAsync<OuraError, unknown>(
      () => res.json(),
      (e) => ({ kind: "parse", message: `Failed to parse Oura response as JSON: ${errMessage(e)}` }),
    )
  })
}
