/**
 * Oura tokens, with no Node API: the token endpoint, and a provider for a fixed token. A Cloudflare
 * Worker uses these through the `./tools` entry. The file-backed OAuth provider is in ./auth.
 */
import type { Either } from "functype"
import { Left, Right, tryCatchAsync } from "functype"

import { USER_AGENT } from "../version"
import { safeBody } from "./body"
import type { OuraError } from "./error"

export const OURA_TOKEN_URL = "https://api.ouraring.com/oauth/token"
export const OURA_AUTHORIZE_URL = "https://cloud.ouraring.com/oauth/authorize"
// Full read set so every collection the tool exposes works. Notably `heart_health` (vO2_max,
// daily_cardiovascular_age), `stress`, `spo2`, `workout`, `session`, `tag`, `ring_configuration`
// each gate their own endpoints; Oura 401s ("not authorized ... scope") without them.
export const OURA_SCOPES =
  "email personal daily heartrate tag workout session spo2 ring_configuration stress heart_health"

/** An OAuth app registered with Oura. */
export type OuraApp = {
  readonly clientId: string
  readonly clientSecret: string
  readonly tokenUrl?: string
}

export type AuthorizeRequest = {
  readonly clientId: string
  /** Must exactly match one registered for the app. */
  readonly redirectUri: string
  readonly authorizeUrl?: string
  readonly scopes?: string
}

/** Build the Oura authorization URL for the browser consent step. Pure and unit-testable. */
export const buildAuthorizeUrl = (app: AuthorizeRequest, state: string): string => {
  const url = new URL(app.authorizeUrl ?? OURA_AUTHORIZE_URL)
  url.searchParams.set("response_type", "code")
  url.searchParams.set("client_id", app.clientId)
  url.searchParams.set("redirect_uri", app.redirectUri)
  url.searchParams.set("scope", app.scopes ?? OURA_SCOPES)
  url.searchParams.set("state", state)
  return url.toString()
}

/** A persisted set of Oura OAuth tokens. `expiresAt` is epoch milliseconds. */
export type TokenSet = {
  readonly accessToken: string
  readonly refreshToken: string
  readonly expiresAt: number
}

/** Produces a valid bearer token, hiding whether it came from a PAT or a refreshed OAuth token. */
export type TokenProvider = {
  /** A valid bearer token, refreshing if the cached one is missing or within the expiry margin. */
  readonly getToken: () => Promise<Either<OuraError, string>>
  /** Drop the cached access token so the next {@link getToken} forces a refresh (call after a 401). */
  readonly invalidate: () => void
  /** Whether a new token can follow a 401. A fixed token has no other to try. */
  readonly renewable: boolean
  /** What to say when Oura refuses the token: only its source knows how to get another. */
  readonly rejected: string
}

export type TokenDeps = {
  readonly fetchFn?: typeof fetch
  /** Injectable clock (epoch ms) so expiry logic is deterministic in tests. */
  readonly now?: () => number
}

/** Oura access tokens are short-lived; assume 24h when the response omits `expires_in`. */
const DEFAULT_EXPIRES_IN_SEC = 86_400

const errMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e))

type OuraTokenResponse = {
  readonly access_token?: unknown
  readonly refresh_token?: unknown
  readonly expires_in?: unknown
}

const httpErrorMessage = (context: "refresh" | "exchange", status: number): string =>
  context === "refresh"
    ? `Oura token refresh failed (HTTP ${status}). The refresh token may be expired or already used ` +
      `(Oura refresh tokens are single-use). Re-run \`oura-ring-mcp-server login\` to re-authorize.`
    : `Oura authorization-code exchange failed (HTTP ${status}). The code may be expired or the ` +
      `redirect URI may not match the one registered for this app.`

/**
 * POST to Oura's token endpoint and parse the response into a {@link TokenSet}. Shared by the
 * refresh-token and authorization-code grants. Oura rotates refresh tokens (each is single-use),
 * so the returned `refreshToken` is always the NEW one and must be persisted.
 */
const postToken = async (
  app: OuraApp,
  grant: Record<string, string>,
  context: "refresh" | "exchange",
  deps: TokenDeps,
): Promise<Either<OuraError, TokenSet>> => {
  const doFetch = deps.fetchFn ?? fetch
  const now = deps.now ?? Date.now

  const body = new URLSearchParams({ ...grant, client_id: app.clientId, client_secret: app.clientSecret })

  const fetched = await tryCatchAsync<OuraError, Response>(
    () =>
      doFetch(app.tokenUrl ?? OURA_TOKEN_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
          "User-Agent": USER_AGENT,
        },
        body,
      }),
    (e) => ({ kind: "network", message: `Oura token request failed: ${errMessage(e)}` }),
  )
  return fetched.flatMapAsync(async (res) => {
    if (!res.ok) {
      const detail = await safeBody(res)
      return Left<OuraError, TokenSet>({
        kind: "auth",
        status: res.status,
        message: httpErrorMessage(context, res.status),
        detail,
      })
    }

    const parsed = await tryCatchAsync<OuraError, OuraTokenResponse>(
      () => res.json() as Promise<OuraTokenResponse>,
      (e) => ({ kind: "parse", message: `Failed to parse Oura token response as JSON: ${errMessage(e)}` }),
    )
    return parsed.flatMap((json) => {
      if (typeof json.access_token !== "string" || typeof json.refresh_token !== "string") {
        return Left<OuraError, TokenSet>({
          kind: "auth",
          message: "Oura token response was missing access_token or refresh_token.",
        })
      }
      const expiresInSec = typeof json.expires_in === "number" ? json.expires_in : DEFAULT_EXPIRES_IN_SEC
      return Right<OuraError, TokenSet>({
        accessToken: json.access_token,
        refreshToken: json.refresh_token,
        expiresAt: now() + expiresInSec * 1000,
      })
    })
  })
}

/**
 * Trade a refresh token for a new {@link TokenSet}. The old refresh token is spent by the attempt, so
 * save the new one before using the access token.
 */
export const refreshTokens = (
  app: OuraApp,
  refreshToken: string,
  deps: TokenDeps = {},
): Promise<Either<OuraError, TokenSet>> =>
  postToken(app, { grant_type: "refresh_token", refresh_token: refreshToken }, "refresh", deps)

/**
 * Exchange an authorization code (from the `login` browser flow) for the initial {@link TokenSet}.
 * `redirectUri` must exactly match the one used to obtain the code and registered with Oura.
 */
export const exchangeAuthCode = (
  app: OuraApp,
  code: string,
  redirectUri: string,
  deps: TokenDeps = {},
): Promise<Either<OuraError, TokenSet>> =>
  postToken(app, { grant_type: "authorization_code", code, redirect_uri: redirectUri }, "exchange", deps)

const PAT_REJECTED = "Oura authentication failed (401). Verify OURA_API_KEY is a valid personal access token."

/** A provider for one fixed token: it always returns that token, and never refreshes. */
export const createStaticTokenProvider = (token: string, rejected: string = PAT_REJECTED): TokenProvider => ({
  getToken: () => Promise.resolve(Right<OuraError, string>(token)),
  invalidate: () => {},
  rejected,
  renewable: false,
})
