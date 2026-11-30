import { describe, expect, it } from "vitest"

import type { Participant, WorkingHours } from "../src/meetings.js"
import { findMeetingTimes, parseClock, workingHours } from "../src/meetings.js"

const hours = (start = "09:00", end = "17:00"): WorkingHours =>
  workingHours(start, end).fold(
    (e) => {
      throw new Error(e.message)
    },
    (h) => h,
  )

const person = (timezone: string, h = hours(), workdays = [1, 2, 3, 4, 5]): Participant => ({
  hours: h,
  timezone,
  workdays,
})

describe("parseClock and workingHours", () => {
  it("reads HH:MM, with 24:00 as the end of the day", () => {
    expect(parseClock("09:30").getOrElse(-1)).toBe(570)
    expect(parseClock("24:00").getOrElse(-1)).toBe(1440)
    expect(parseClock("24:30").isLeft()).toBe(true)
    expect(parseClock("9am").isLeft()).toBe(true)
  })

  it("rejects hours that end before they start", () => {
    expect(workingHours("17:00", "09:00").isLeft()).toBe(true)
    expect(workingHours("09:00", "09:00").isLeft()).toBe(true)
  })
})

describe("findMeetingTimes", () => {
  it("finds the overlap between New York and London", () => {
    const search = findMeetingTimes(
      [person("America/New_York"), person("Europe/London")],
      { day: 1, month: 12, year: 2026 },
      1,
      30,
    )
    expect(search.windows).toHaveLength(1)
    expect(search.windows[0]).toMatchObject({
      durationMinutes: 180,
      end: "2026-12-01T17:00:00.000Z",
      start: "2026-12-01T14:00:00.000Z",
    })
    expect(search.windows[0]?.local).toEqual([
      { end: "2026-12-01T12:00", start: "2026-12-01T09:00", timezone: "America/New_York", weekday: "Tuesday" },
      { end: "2026-12-01T17:00", start: "2026-12-01T14:00", timezone: "Europe/London", weekday: "Tuesday" },
    ])
  })

  it("reads each zone's own clock when only one has changed for daylight saving", () => {
    // 10 March 2026: New York is on EDT since the 8th, London on GMT until the 29th.
    const search = findMeetingTimes(
      [person("America/New_York"), person("Europe/London")],
      { day: 10, month: 3, year: 2026 },
      1,
      30,
    )
    expect(search.windows.map((w) => [w.start, w.durationMinutes])).toEqual([["2026-03-10T13:00:00.000Z", 240]])
  })

  it("handles offsets that aren't whole hours", () => {
    // Kathmandu is UTC+05:45 and Kolkata UTC+05:30.
    const search = findMeetingTimes(
      [person("Asia/Kathmandu"), person("Asia/Kolkata")],
      { day: 1, month: 12, year: 2026 },
      1,
      30,
    )
    expect(search.windows.map((w) => [w.start, w.end])).toEqual([
      ["2026-12-01T03:30:00.000Z", "2026-12-01T11:15:00.000Z"],
    ])
  })

  it("answers no overlap with an empty list, not an error", () => {
    const search = findMeetingTimes(
      [person("America/New_York"), person("Asia/Tokyo")],
      { day: 1, month: 12, year: 2026 },
      5,
      30,
    )
    expect(search.windows).toEqual([])
    expect(search.total).toBe(0)
  })

  it("leaves out weekends and windows shorter than the minimum", () => {
    const weekend = findMeetingTimes(
      [person("America/New_York"), person("Europe/London")],
      { day: 28, month: 11, year: 2026 },
      2,
      30,
    )
    expect(weekend.windows).toEqual([])
    const tooShort = findMeetingTimes(
      [person("America/New_York"), person("Europe/London")],
      { day: 1, month: 12, year: 2026 },
      1,
      181,
    )
    expect(tooShort.windows).toEqual([])
  })

  it("finds a window on the far side of the date line, on the organizer's calendar", () => {
    // Tokyo's Monday morning is New York's Sunday evening, outside NY's hours,
    // but a New Yorker working Sunday evenings overlaps it.
    const search = findMeetingTimes(
      [person("America/New_York", hours("18:00", "23:00"), [7]), person("Asia/Tokyo")],
      { day: 29, month: 11, year: 2026 },
      1,
      30,
    )
    expect(search.windows.map((w) => w.local.map((l) => `${l.weekday} ${l.start}`))).toEqual([
      ["Sunday 2026-11-29T19:00", "Monday 2026-11-30T09:00"],
    ])
  })

  it("merges touching days into one window", () => {
    const allDay = hours("00:00", "24:00")
    const search = findMeetingTimes(
      [person("UTC", allDay, [1, 2, 3, 4, 5, 6, 7]), person("UTC", allDay, [1, 2, 3, 4, 5, 6, 7])],
      { day: 1, month: 12, year: 2026 },
      3,
      30,
    )
    expect(search.windows.map((w) => w.durationMinutes)).toEqual([3 * 24 * 60])
  })

  it("keeps a midnight-skipping zone's window on its start date and its last hour", () => {
    // Beirut skips 2026-03-29T00:00. The range must start on the 29th, not the 28th.
    const allDay = findMeetingTimes(
      [person("Asia/Beirut", hours("00:00", "24:00"), [1, 2, 3, 4, 5, 6, 7])],
      { day: 29, month: 3, year: 2026 },
      1,
      30,
    )
    expect(allDay.windows[0]?.local[0]?.start).toBe("2026-03-29T01:00")
    // The evening before, 16:00 to midnight is the full eight hours.
    const evening = findMeetingTimes(
      [person("Asia/Beirut", hours("16:00", "24:00"), [1, 2, 3, 4, 5, 6, 7])],
      { day: 28, month: 3, year: 2026 },
      1,
      30,
    )
    expect(evening.windows.map((w) => w.durationMinutes)).toEqual([480])
  })

  it("never starts before a participant's hours on a spring-forward morning", () => {
    const search = findMeetingTimes(
      [person("Europe/Berlin", hours("02:30", "10:00"), [7])],
      { day: 29, month: 3, year: 2026 },
      1,
      30,
    )
    expect(search.windows[0]?.local[0]?.start).toBe("2026-03-29T03:30")
  })

  it("covers whole days on the first participant's calendar", () => {
    const search = findMeetingTimes([person("America/New_York")], { day: 1, month: 12, year: 2026 }, 2, 30)
    expect([search.rangeStart, search.rangeEnd]).toEqual(["2026-12-01T05:00:00.000Z", "2026-12-03T05:00:00.000Z"])
    expect(search.windows).toHaveLength(2)
  })
})
