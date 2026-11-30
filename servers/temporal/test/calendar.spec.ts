import { describe, expect, it } from "vitest"

import type { CivilDate } from "../src/calendar.js"
import {
  addDays,
  dateFacts,
  dateFromInput,
  datePoint,
  epochDay,
  formatCivilDate,
  fromEpochDay,
  isoWeek,
  isoWeekday,
  parseCivilDate,
} from "../src/calendar.js"

const d = (iso: string): CivilDate =>
  parseCivilDate(iso).fold(
    (e) => {
      throw new Error(e.message)
    },
    (date) => date,
  )

describe("parseCivilDate", () => {
  it("reads YYYY-MM-DD", () => {
    expect(d("2026-11-29")).toEqual({ day: 29, month: 11, year: 2026 })
  })

  it("rejects a day that doesn't exist, naming the month's length", () => {
    parseCivilDate("2026-02-29").fold(
      (error) => expect(error.hint).toContain("28 days"),
      () => expect.fail("expected a Left"),
    )
    expect(parseCivilDate("2026-13-01").isLeft()).toBe(true)
    expect(parseCivilDate("2026-11-00").isLeft()).toBe(true)
    expect(parseCivilDate("29/11/2026").isLeft()).toBe(true)
    expect(parseCivilDate("0000-01-01").isLeft()).toBe(true)
  })

  it("accepts Feb 29 only in a leap year", () => {
    expect(parseCivilDate("2028-02-29").isRight()).toBe(true)
    expect(parseCivilDate("2000-02-29").isRight()).toBe(true)
    expect(parseCivilDate("2100-02-29").isLeft()).toBe(true)
  })
})

describe("day numbers", () => {
  it("round-trips, including years 0-99 that Date.UTC reads as 1900-1999", () => {
    for (const iso of ["1970-01-01", "2026-11-29", "2000-02-29", "0050-06-15", "0001-01-01", "9999-12-31"]) {
      expect(formatCivilDate(fromEpochDay(epochDay(d(iso))))).toBe(iso)
    }
    expect(epochDay(d("1970-01-01"))).toBe(0)
  })

  it("adds days across months, years and leap days", () => {
    expect(formatCivilDate(addDays(d("2028-02-28"), 1))).toBe("2028-02-29")
    expect(formatCivilDate(addDays(d("2026-12-31"), 1))).toBe("2027-01-01")
    expect(formatCivilDate(addDays(d("2026-03-01"), -1))).toBe("2026-02-28")
  })
})

describe("weekdays and ISO weeks", () => {
  it("numbers weekdays Monday 1 to Sunday 7", () => {
    expect(isoWeekday(d("2026-11-30"))).toBe(1)
    expect(isoWeekday(d("2026-11-29"))).toBe(7)
    expect(isoWeekday(d("1970-01-01"))).toBe(4)
  })

  it("puts a week in the year that holds its Thursday", () => {
    // Monday 30 Dec 2024 starts week 1 of 2025.
    expect(isoWeek(d("2024-12-30"))).toEqual({ week: 1, year: 2025 })
    // 2026 starts on a Thursday, so it has 53 weeks, and 1 Jan 2027 is in the last.
    expect(isoWeek(d("2027-01-01"))).toEqual({ week: 53, year: 2026 })
    expect(isoWeek(d("2026-01-01"))).toEqual({ week: 1, year: 2026 })
    expect(isoWeek(d("2021-01-03"))).toEqual({ week: 53, year: 2020 })
  })
})

describe("dateFacts", () => {
  it("gives the calendar facts for a date", () => {
    expect(dateFacts(d("2026-11-29"))).toEqual({
      date: "2026-11-29",
      dayOfYear: 333,
      daysInMonth: 30,
      daysInYear: 365,
      isLeapYear: false,
      isoWeek: 48,
      isoWeekYear: 2026,
      isoWeekday: 7,
      quarter: 4,
      weekday: "Sunday",
    })
  })

  it("counts the leap day in the day of the year", () => {
    expect(dateFacts(d("2028-12-31")).dayOfYear).toBe(366)
    expect(dateFacts(d("2028-02-29")).daysInMonth).toBe(29)
  })
})

describe("dateFromInput and datePoint", () => {
  it("takes a calendar date as written, with no zone shift", () => {
    // Kiritimati is UTC+14: a date mustn't move by a day on the way through UTC.
    expect(dateFromInput("2026-08-17", "Pacific/Kiritimati").map(formatCivilDate).getOrElse("")).toBe("2026-08-17")
    expect(dateFromInput("2026-08-17", "Pacific/Pago_Pago").map(formatCivilDate).getOrElse("")).toBe("2026-08-17")
  })

  it("takes a timestamp's date on the zone's wall clock", () => {
    expect(dateFromInput("2026-08-17T02:00:00Z", "America/New_York").map(formatCivilDate).getOrElse("")).toBe(
      "2026-08-16",
    )
  })

  it("reads a calendar date's zone state at local noon", () => {
    datePoint("2026-03-08", "America/New_York").fold(
      () => expect.fail("expected a Right"),
      // Noon EDT on the day US daylight saving starts.
      ({ instant }) => expect(instant.toISOString()).toBe("2026-03-08T16:00:00.000Z"),
    )
  })

  it("reads a year 1-99 date's zone state in that year", () => {
    datePoint("0050-06-01", "UTC").fold(
      () => expect.fail("expected a Right"),
      ({ instant }) => expect(instant.getUTCFullYear()).toBe(50),
    )
  })

  it("defaults to today in the zone", () => {
    expect(datePoint(undefined, "UTC").isRight()).toBe(true)
  })

  it("rejects what is neither a date nor a timestamp, with a hint for both", () => {
    dateFromInput("next tuesday", "UTC").fold(
      (error) => expect(error.hint).toContain("YYYY-MM-DD"),
      () => expect.fail("expected a Left"),
    )
  })
})
