import { describe, expect, it } from "vitest"

import { respond } from "../src/lib/respond"

/** Every tool answers through this, so a failure has to come back as text and never reject. */
describe("respond", () => {
  it("gives the tool's answer", async () => {
    await expect(respond(() => Promise.resolve("ok"))).resolves.toBe("ok")
  })

  it("explains a rejection", async () => {
    await expect(respond(() => Promise.reject(new Error("offline")), String)).resolves.toBe("Error: offline")
  })

  it("explains a throw before the first await, such as a missing API key", async () => {
    const run = (): Promise<string> => {
      throw new Error("USPTO_API_KEY is required")
    }
    await expect(respond(run)).resolves.toContain("USPTO_API_KEY is required")
  })
})
