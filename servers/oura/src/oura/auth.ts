import { mkdir, readFile, writeFile } from "node:fs/promises"
import { dirname } from "node:path"

import type { Either, Option } from "functype"
import { Left, None, Ref, Right, Some, Try, tryCatchAsync } from "functype"

import type { AuthConfig, OAuthAuth } from "../config"
import type { OuraError } from "./error"
import { createStaticTokenProvider, refreshTokens, type TokenDeps, type TokenProvider, type TokenSet } from "./token"

export type AuthDeps = TokenDeps & {
  /** Read the token store; resolve to `None` when it does not exist. */
  readonly readStore?: (path: string) => Promise<Option<string>>
  /** Persist the token store. Must create parent dirs and write restrictively (0600). */
  readonly writeStore?: (path: string, contents: string) => Promise<void>
}

/** Refresh a few seconds early so an in-flight request never rides an about-to-expire token. */
const REFRESH_MARGIN_MS = 60_000
const errMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e))

const defaultReadStore = (path: string): Promise<Option<string>> =>
  readFile(path, "utf8").then(
    (contents) => Some(contents),
    (e: NodeJS.ErrnoException) => (e.code === "ENOENT" ? None<string>() : Promise.reject(e)),
  )

const defaultWriteStore = async (path: string, contents: string): Promise<void> => {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, contents, { mode: 0o600 })
}

/** The stored tokens. A corrupt store counts as absent, so the user is asked to log in again. */
const parseStore = (raw: string): Option<TokenSet> =>
  Try(() => {
    const { accessToken, refreshToken, expiresAt } = JSON.parse(raw) as Partial<TokenSet>
    return typeof accessToken === "string" && typeof refreshToken === "string" && typeof expiresAt === "number"
      ? Some<TokenSet>({ accessToken, refreshToken, expiresAt })
      : None<TokenSet>()
  }).getOrElse(() => None<TokenSet>())

/** Persist a {@link TokenSet} to the store (creates parent dirs, writes 0600). Used by `login`. */
export const writeTokenStore = (path: string, tokens: TokenSet, deps: AuthDeps = {}): Promise<void> =>
  (deps.writeStore ?? defaultWriteStore)(path, JSON.stringify(tokens))

/**
 * OAuth token provider. Loads the token store lazily, refreshes when the access token is missing
 * or near expiry, and persists the rotated refresh token BEFORE returning the access token so a
 * crash can never strand us with a spent refresh token. Refreshes are single-flight: concurrent
 * callers share one in-flight refresh, so the single-use refresh token is never double-spent.
 */
export const createOAuthTokenProvider = (auth: OAuthAuth, deps: AuthDeps = {}): TokenProvider => {
  const now = deps.now ?? Date.now
  const readStore = deps.readStore ?? defaultReadStore
  const writeStore = deps.writeStore ?? defaultWriteStore

  const cached = Ref<Option<TokenSet>>(None())
  const inflight = Ref<Option<Promise<Either<OuraError, string>>>>(None())

  // Load the store only while we have no token set in memory. This means a `login` that happens
  // AFTER the server started (store empty at boot) is picked up on the next call — no restart. Once
  // we hold a token set, we keep it and let expiry drive refreshes rather than re-reading each call.
  const ensureLoaded = async (): Promise<void> => {
    if (cached.get().isSome()) return
    const raw = await tryCatchAsync<OuraError, Option<string>>(
      () => readStore(auth.tokenStorePath),
      (e) => ({ kind: "auth", message: `Failed to read token store ${auth.tokenStorePath}: ${errMessage(e)}` }),
    )
    // A read failure is non-fatal: `cached` stays empty, so doRefresh reports the login prompt.
    cached.set(raw.getOrElse(() => None<string>()).flatMap(parseStore))
  }

  const doRefresh = (): Promise<Either<OuraError, string>> =>
    cached
      .get()
      .filter(({ refreshToken }) => refreshToken !== "")
      .foldAsync<Either<OuraError, string>>(
        () =>
          Promise.resolve(
            Left<OuraError, string>({
              kind: "auth",
              message:
                `No stored Oura tokens at ${auth.tokenStorePath}. Run \`oura-ring-mcp-server login\` once ` +
                `to authorize and create the token store.`,
            }),
          ),
        async ({ refreshToken }) => {
          const refreshed = await refreshTokens(auth, refreshToken, deps)
          return refreshed.flatMapAsync(async (tokens) => {
            const persisted = await tryCatchAsync<OuraError, void>(
              () => writeStore(auth.tokenStorePath, JSON.stringify(tokens)),
              (e) => ({
                kind: "auth",
                message: `Failed to persist token store ${auth.tokenStorePath}: ${errMessage(e)}`,
              }),
            )
            // Only tokens that were saved are used: see the note on createOAuthTokenProvider.
            return persisted.map(() => {
              cached.set(Some(tokens))
              return tokens.accessToken
            })
          })
        },
      )

  const run = async (): Promise<Either<OuraError, string>> => {
    await ensureLoaded()
    return cached
      .get()
      .filter(({ expiresAt }) => expiresAt - now() > REFRESH_MARGIN_MS)
      .foldAsync(doRefresh, ({ accessToken }) => Promise.resolve(Right<OuraError, string>(accessToken)))
  }

  const getToken = (): Promise<Either<OuraError, string>> =>
    inflight.get().getOrElse(() => {
      const refresh = run().finally(() => inflight.set(None()))
      inflight.set(Some(refresh))
      return refresh
    })

  const invalidate = (): void => cached.update((tokens) => tokens.map((set) => ({ ...set, expiresAt: 0 })))

  return {
    getToken,
    invalidate,
    rejected:
      "Oura authentication failed (401) even after refreshing. The refresh token may be revoked; run " +
      "`oura-ring-mcp-server login` to re-authorize.",
    renewable: true,
  }
}

/** Build the right {@link TokenProvider} for the resolved {@link AuthConfig}. */
export const createTokenProvider = (auth: AuthConfig, deps: AuthDeps = {}): TokenProvider =>
  auth.mode === "pat" ? createStaticTokenProvider(auth.apiKey) : createOAuthTokenProvider(auth, deps)
