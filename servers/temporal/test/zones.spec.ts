import { describe, expect, it } from "vitest"

import { dstState, findTimezones, nextTransition, offsetReader } from "../src/zones.js"

// The zone list and names come from the runtime's ICU data, which differs by
// runtime and version. These tests check what should hold anywhere, not exact
// lists or counts.

const at = new Date("2026-11-29T12:00:00Z")

const ids = (query: string): string[] => findTimezones(query, at).matches.map((m) => m.id)

describe("offsetReader", () => {
  it("reads offsets in both directions and in part-hours", () => {
    expect(offsetReader("America/New_York")(new Date("2026-08-01T12:00:00Z"))).toBe(-240)
    expect(offsetReader("America/New_York")(new Date("2026-01-01T12:00:00Z"))).toBe(-300)
    expect(offsetReader("Asia/Kathmandu")(at)).toBe(345)
    expect(offsetReader("UTC")(at)).toBe(0)
  })
})

describe("dstState", () => {
  it("knows daylight saving in the northern summer", () => {
    expect(dstState(new Date("2026-08-01T12:00:00Z"), "America/New_York")).toEqual({
      isDst: true,
      observesDst: true,
      offset: "-04:00",
      standardOffset: "-05:00",
    })
    expect(dstState(new Date("2026-01-15T12:00:00Z"), "America/New_York").isDst).toBe(false)
  })

  it("knows daylight saving in the southern summer", () => {
    expect(dstState(new Date("2026-01-15T12:00:00Z"), "Australia/Sydney")).toMatchObject({
      isDst: true,
      offset: "+11:00",
      standardOffset: "+10:00",
    })
    expect(dstState(new Date("2026-07-15T12:00:00Z"), "Australia/Sydney").isDst).toBe(false)
  })

  it("says a zone without daylight saving never has it", () => {
    expect(dstState(at, "Asia/Tokyo")).toMatchObject({ isDst: false, observesDst: false, offset: "+09:00" })
  })
})

describe("nextTransition", () => {
  it("finds the next US change to the second", () => {
    expect(nextTransition(at, "America/New_York").orUndefined()).toEqual({
      at: "2027-03-14T07:00:00.000Z",
      offsetAfter: "-04:00",
      offsetBefore: "-05:00",
    })
  })

  it("finds the next southern change", () => {
    // Sydney leaves AEDT at 03:00 local on the first Sunday of April.
    expect(nextTransition(at, "Australia/Sydney").orUndefined()).toEqual({
      at: "2027-04-03T16:00:00.000Z",
      offsetAfter: "+10:00",
      offsetBefore: "+11:00",
    })
  })

  it("finds none for a zone without changes", () => {
    expect(nextTransition(at, "Asia/Tokyo").isNone()).toBe(true)
    expect(nextTransition(at, "UTC").isNone()).toBe(true)
  })

  it("lands on the first instant of the new offset", () => {
    nextTransition(at, "Europe/London").fold(
      () => expect.fail("expected a transition"),
      (transition) => {
        const change = new Date(transition.at)
        const read = offsetReader("Europe/London")
        expect(read(change)).toBe(60)
        expect(read(new Date(change.getTime() - 1000))).toBe(0)
      },
    )
  })
})

describe("findTimezones", () => {
  it("finds a zone by id, by city, and by a city with a space", () => {
    expect(ids("Asia/Tokyo")[0]).toBe("Asia/Tokyo")
    expect(ids("tokyo")).toContain("Asia/Tokyo")
    expect(ids("new york")).toContain("America/New_York")
    expect(ids("Sao Paulo")).toContain("America/Sao_Paulo")
  })

  it("labels a listed zone's city as a city match, and an unlisted id as an alias", () => {
    const by = (query: string, id: string): string | undefined =>
      findTimezones(query, at).matches.find((m) => m.id === id)?.matchedBy
    expect(by("tokyo", "Asia/Tokyo")).toBe("city")
    expect(by("new york", "America/New_York")).toBe("city")
    // The runtime lists Asia/Calcutta and accepts Asia/Kolkata.
    expect(by("Kolkata", "Asia/Kolkata")).toBe("alias")
  })

  it("returns ids in their listed or canonical spelling, never as typed", () => {
    expect(ids("asia/tokyo")[0]).toBe("Asia/Tokyo")
    expect(ids("utc")[0]).toBe("UTC")
    expect(ids("port-au-prince")).toContain("America/Port-au-Prince")
  })

  it("reads a space where an id has an underscore, after the slash too", () => {
    expect(ids("America/New York")).toContain("America/New_York")
  })

  it("puts a time named by a region word before the region's ids", () => {
    expect(ids("pacific")).toContain("America/Los_Angeles")
  })

  it("finds zones by name and abbreviation", () => {
    expect(ids("EST")).toContain("America/Detroit")
    expect(findTimezones("eastern time", at).total).toBeGreaterThan(1)
    expect(ids("India Standard Time").length).toBeGreaterThan(0)
  })

  it("doesn't read a short query inside a longer word", () => {
    // "est" is in Budapest and "ist" in Istanbul; neither is a match.
    expect(ids("EST")).not.toContain("Europe/Budapest")
    expect(ids("IST")).not.toContain("Europe/Istanbul")
  })

  it("doesn't take ICU's three-letter legacy ids as zones", () => {
    // ICU accepts "BST" as an id and reads it as Bangladesh.
    expect(ids("BST")).not.toContain("BST")
    expect(ids("BST")).not.toContain("Asia/Dhaka")
  })

  it("returns every match for an ambiguous abbreviation", () => {
    expect(findTimezones("CST", at).total).toBeGreaterThan(1)
  })

  it("finds nothing for a city that isn't in a zone id", () => {
    expect(findTimezones("Boston", at)).toEqual({ matches: [], total: 0 })
    expect(findTimezones("   ", at)).toEqual({ matches: [], total: 0 })
  })

  it("describes each match", () => {
    const [match] = findTimezones("Asia/Tokyo", at).matches
    expect(match).toMatchObject({ id: "Asia/Tokyo", matchedBy: "id", observesDst: false, offset: "+09:00" })
    expect(match?.name).toContain("Japan")
  })

  it("caps the list and reports the total", () => {
    const found = findTimezones("America", at)
    expect(found.matches.length).toBeLessThanOrEqual(25)
    expect(found.total).toBeGreaterThan(found.matches.length)
  })
})
