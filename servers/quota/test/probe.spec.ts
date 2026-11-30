import { afterEach, describe, expect, it, vi } from "vitest"

import { defaultConfig } from "../src/defaults"
import { QuotaLedger } from "../src/ledger/durable-object"
import type { Sql } from "../src/ledger/store"
import { memorySql } from "./helpers/sqlite"

// The broker's own probe is best effort: a failure inside it must never fail the call that set it
// off. Since functype 2.5 a throw inside an IO's map is a defect that recover doesn't see, so the
// probe catches defects too. This makes the throw a failed SQLite write, as a full disk would.

/** memorySql, except that writing an observation fails. */
const failingObservations = (): Sql => {
  const sql = memorySql()
  return {
    exec: (query, ...bindings) => {
      if (query.includes("INSERT INTO observations")) throw new Error("SQLITE_FULL")
      return sql.exec(query, ...bindings)
    },
  }
}

/** A /rate_limit answer whose core budget resets within its one-hour window, so the ledger keeps it. */
const rateLimit = (): unknown => ({
  resources: { core: { limit: 5000, remaining: 4000, reset: Math.floor(Date.now() / 1000) + 1800, used: 1000 } },
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("the broker's probe", () => {
  it("answers a status call when recording the probe's reading fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(rateLimit()), { status: 200 })),
    )
    const [service] = defaultConfig.services
    expect(service?.probe?.http).toBeDefined()

    const ledger = new QuotaLedger({ storage: { sql: failingObservations() } }, { GITHUB_PROBE_TOKEN: "t" })
    const response = await ledger.fetch(
      new Request("https://ledger/", {
        body: JSON.stringify({ op: "status", policies: service?.policies ?? [], service }),
        method: "POST",
      }),
    )

    expect(response.status).toBe(200)
    expect(fetch).toHaveBeenCalledTimes(1)
  })
})
