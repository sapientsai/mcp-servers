/**
 * The Oura tool, registered on a somamcp server.
 *
 * Runtime-agnostic on purpose: it takes the server rather than creating one, and nothing it imports
 * needs Node, so a Cloudflare Worker can serve the same tool the CLI does.
 */
import { Option } from "functype"
import type { SessionAuth, SomaServerInstance } from "somamcp"

import { OURA_API_BASE } from "./oura/client"
import type { TokenProvider } from "./oura/token"
import { createOuraDataTool } from "./tools/ouraData"

export { OURA_API_BASE, OURA_SANDBOX_BASE } from "./oura/client"
export type { OuraError, OuraErrorKind } from "./oura/error"
export {
  buildAuthorizeUrl,
  createStaticTokenProvider,
  exchangeAuthCode,
  type OuraApp,
  refreshTokens,
  type TokenProvider,
  type TokenSet,
} from "./oura/token"
export { type Semver, VERSION } from "./version"

export type OuraToolsOptions<T extends SessionAuth = SessionAuth> = {
  /**
   * The Oura token source for one tool call, given that call's session. One Worker serves many people
   * at once, so never return a source that belongs to anyone but the session's own person.
   */
  readonly tokenProvider: (session: T | undefined) => TokenProvider
  /** Defaults to {@link OURA_API_BASE}. `OURA_SANDBOX_BASE` serves Oura's demo data. */
  readonly apiBase?: string
}

/** Registers `oura_data` on `server`. */
export const registerOuraTools = <T extends SessionAuth>(
  server: SomaServerInstance<T>,
  { apiBase, tokenProvider }: OuraToolsOptions<T>,
): void => {
  server.addTool(createOuraDataTool<T>({ apiBase: Option(apiBase).getOrElse(() => OURA_API_BASE) }, tokenProvider))
}
