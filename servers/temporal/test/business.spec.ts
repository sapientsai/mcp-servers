import { describe, expect, it } from "vitest"

import type { BusinessCalendar } from "../src/business.js"
import { addBusinessDays, businessCalendar, businessDaysBetween, MAX_BUSINESS_DAYS } from "../src/business.js"
import type { CivilDate } from "../src/calendar.js"
import { addDays, formatCivilDate, isoWeekday, parseCivilDate } from "../src/calendar.js"

const d = (iso: string): CivilDate =>
  parseCivilDate(iso).fold(
    (e) => {
      throw new Error(e.message)
    },
    (date) => date,
  )

const calendar = (holidays: string[] = [], workdays?: number[]): BusinessCalendar =>
  businessCalendar(holidays, workdays).fold(
    (e) => {
      throw new Error(e.message)
    },
    (c) => c,
  )

const add = (iso: string, count: number, cal = calendar()): string =>
  formatCivilDate(addBusinessDays(d(iso), count, cal).result)

const between = (from: string, to: string, cal = calendar()): number =>
  businessDaysBetween(d(from), d(to), cal).fold(
    (e) => {
      throw new Error(e.message)
    },
    (count) => count.businessDays,
  )

describe("addBusinessDays", () => {
  it("never counts the start: one business day after a Friday or a Saturday is the Monday", () => {
    expect(add("2026-11-27", 1)).toBe("2026-11-30")
    expect(add("2026-11-28", 1)).toBe("2026-11-30")
  })

  it("moves back with a negative count", () => {
    expect(add("2026-11-30", -1)).toBe("2026-11-27")
    expect(add("2026-11-29", -1)).toBe("2026-11-27")
  })

  it("leaves the date alone for zero, business day or not", () => {
    expect(add("2026-11-28", 0)).toBe("2026-11-28")
  })

  it("skips holidays on workdays and lists them", () => {
    const moved = addBusinessDays(d("2026-12-24"), 1, calendar(["2026-12-25", "2026-12-26"]))
    expect(formatCivilDate(moved.result)).toBe("2026-12-28")
    // The 26th is a Saturday, so it wasn't a workday to skip.
    expect(moved.holidaysSkipped).toEqual(["2026-12-25"])
    expect(moved.calendarDays).toBe(4)
  })

  it("follows the workdays given", () => {
    // A Sunday-to-Thursday week: one business day after Thursday is Sunday.
    expect(add("2026-12-03", 1, calendar([], [7, 1, 2, 3, 4]))).toBe("2026-12-06")
    // Sundays only.
    expect(add("2026-11-29", 2, calendar([], [7]))).toBe("2026-12-13")
  })

  it("walks the largest count allowed without overflowing the stack", () => {
    expect(addBusinessDays(d("2026-01-01"), MAX_BUSINESS_DAYS, calendar([], [7])).calendarDays).toBe(
      MAX_BUSINESS_DAYS * 7 - 4,
    )
  })
})

describe("businessDaysBetween", () => {
  it("counts the end and not the start: Monday to Friday is 4", () => {
    expect(between("2026-11-23", "2026-11-27")).toBe(4)
    expect(between("2026-11-27", "2026-11-23")).toBe(-4)
    expect(between("2026-11-23", "2026-11-23")).toBe(0)
  })

  it("leaves out holidays and lists them", () => {
    businessDaysBetween(d("2026-12-21"), d("2026-12-31"), calendar(["2026-12-25", "2026-12-27"])).fold(
      () => expect.fail("expected a Right"),
      (count) => {
        expect(count.businessDays).toBe(7)
        expect(count.holidaysExcluded).toEqual(["2026-12-25"])
        expect(count.calendarDays).toBe(10)
      },
    )
  })

  it("is the inverse of addBusinessDays", () => {
    const cal = calendar(["2026-12-25", "2027-01-01", "2026-11-26"])
    for (const start of ["2026-11-20", "2026-11-28", "2026-12-24", "2026-12-31"]) {
      for (const n of [-40, -7, -1, 0, 1, 2, 5, 13, 40]) {
        const end = add(start, n, cal)
        expect(between(start, end, cal), `${start} ${n} -> ${end}`).toBe(n)
      }
    }
  })

  it("matches a day-by-day count for any end date, business day or not", () => {
    const holidays = ["2026-12-25", "2026-11-26"]
    const cal = calendar(holidays)
    // Counted independently: a weekday (ISO 1-5) that isn't a holiday.
    const isBusiness = (day: CivilDate): boolean => isoWeekday(day) <= 5 && !holidays.includes(formatCivilDate(day))
    const start = d("2026-11-25")
    for (let offset = -30; offset <= 45; offset += 1) {
      const end = addDays(start, offset)
      // Forward: the days after the start up to the end. Backward: the end up to the day before the start.
      const span = Array.from({ length: Math.abs(offset) }, (_, i) =>
        offset >= 0 ? addDays(start, i + 1) : addDays(end, i),
      )
      const counted = span.filter(isBusiness).length
      expect(between(formatCivilDate(start), formatCivilDate(end), cal), formatCivilDate(end)).toBe(
        offset >= 0 ? counted : -counted,
      )
    }
  })

  it("refuses a span over the limit", () => {
    expect(businessDaysBetween(d("1900-01-01"), d("2026-01-01"), calendar()).isLeft()).toBe(true)
  })
})

describe("businessCalendar", () => {
  it("rejects a malformed holiday by name", () => {
    businessCalendar(["2026-12-25", "Christmas"]).fold(
      (error) => expect(error.message).toContain("Christmas"),
      () => expect.fail("expected a Left"),
    )
    expect(businessCalendar(["2026-02-30"]).isLeft()).toBe(true)
  })

  it("rejects an empty workweek, which would never end", () => {
    expect(businessCalendar([], []).isLeft()).toBe(true)
  })

  it("defaults to Monday to Friday", () => {
    const start = d("2026-11-30")
    expect(Array.from({ length: 7 }, (_, i) => add(formatCivilDate(addDays(start, i - 1)), 1))).toEqual([
      "2026-11-30",
      "2026-12-01",
      "2026-12-02",
      "2026-12-03",
      "2026-12-04",
      "2026-12-07",
      "2026-12-07",
    ])
  })
})
