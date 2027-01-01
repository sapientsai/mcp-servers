import { type SessionAuth, UserError } from "somamcp"

import { type OuraApi, type RequestDeps, requestOura } from "../oura/client"
import { COLLECTIONS } from "../oura/collections"
import { type OuraDataParams, ouraDataParams } from "../oura/params"
import type { TokenProvider } from "../oura/token"

const collectionCatalogue = COLLECTIONS.map((c) => `- ${c.name}: ${c.description}`).join("\n")

const DESCRIPTION = `Fetch data from the Oura Ring API v2.

Pick a \`collection\` and provide the matching date range:
- Daily collections use \`start_date\`/\`end_date\` (YYYY-MM-DD). If both are omitted, the last 7 days, today included, are returned.
- Time-series collections (heartrate, ring_battery_level) use \`start_datetime\`/\`end_datetime\` (ISO-8601), or \`latest: true\`.
- \`personal_info\` takes no parameters; \`ring_configuration\` is a plain list.
- Any list collection with a document id can be fetched directly via \`document_id\`.
Large lists paginate: pass the returned \`next_token\` to fetch the next page.

Available collections:
${collectionCatalogue}`

/**
 * Build the consolidated `oura_data` tool. `tokenProvider` gives the token source for one call, from
 * that call's session: a server for one person returns the same provider every time, so its token cache
 * and single refresh hold across calls. `deps` lets tests supply a fake fetch and clock.
 */
export const createOuraDataTool = <T extends SessionAuth = SessionAuth>(
  api: OuraApi,
  tokenProvider: (session: T | undefined) => TokenProvider,
  deps: RequestDeps = {},
) => ({
  name: "oura_data",
  description: DESCRIPTION,
  parameters: ouraDataParams,
  annotations: {
    readOnlyHint: true,
    openWorldHint: true,
    title: "Oura Ring data",
  },
  execute: async (args: OuraDataParams, context: { readonly session?: T }) => {
    const result = await requestOura(api, args, tokenProvider(context.session), deps)
    return JSON.stringify(
      result.orThrow((err) => new UserError(err.message)),
      null,
      2,
    )
  },
})
