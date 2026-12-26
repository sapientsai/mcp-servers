import type { Either } from "functype"
import { Left, Right, Set } from "functype"

import type { CivilDate } from "./calendar.js"
import { epochDay, formatCivilDate, fromEpochDay, isoWeekdayOfEpochDay, parseCivilDate } from "./calendar.js"
import type { TemporalError } from "./clock.js"

// Business-day arithmetic on calendar dates. Holidays aren't built in: public
// holidays differ by country, region and employer and change every year, so a
// table here would be wrong somewhere and stale soon. The caller passes them.

const fail = (message: string, hint: string): Either<TemporalError, never> => Left({ hint, message })

export const DEFAULT_WORKDAYS: readonly number[] = [1, 2, 3, 4, 5]
export const MAX_BUSINESS_DAYS = 10_000
export const MAX_HOLIDAYS = 1_000
/** The widest span business_days_between counts across, about 110 years. */
export const MAX_SPAN_DAYS = 40_000

export type BusinessCalendar = {
  /** Holidays as day numbers (days since 1970-01-01). */
  holidays: Set<number>
  /** ISO weekdays that are working days: 1 is Monday, 7 is Sunday. */
  workdays: Set<number>
}

/** Builds a calendar, rejecting a malformed holiday by name. */
export const businessCalendar = (
  holidays: readonly string[] = [],
  workdays: readonly number[] = DEFAULT_WORKDAYS,
): Either<TemporalError, BusinessCalendar> => {
  if (workdays.length === 0) {
    return fail("No workdays given", "Pass at least one ISO weekday, such as [1, 2, 3, 4, 5] for Monday to Friday.")
  }
  const parsed = holidays.map((holiday) => parseCivilDate(holiday))
  const bad = parsed.find((result) => result.isLeft())
  if (bad !== undefined) {
    return bad.fold(
      (error) => fail(`Invalid holiday: ${error.message}`, `${error.hint} Each holiday is one date.`),
      () => fail("Invalid holiday", "Each holiday is one date, such as '2026-12-25'."),
    )
  }
  const days = parsed.flatMap((result) =>
    result.fold(
      () => [],
      (date: CivilDate) => [epochDay(date)],
    ),
  )
  return Right({ holidays: Set(days), workdays: Set(workdays) })
}

const isBusinessDay = (calendar: BusinessCalendar, day: number): boolean =>
  calendar.workdays.has(isoWeekdayOfEpochDay(day)) && !calendar.holidays.has(day)

const isSkippedHoliday = (calendar: BusinessCalendar, day: number): boolean =>
  calendar.workdays.has(isoWeekdayOfEpochDay(day)) && calendar.holidays.has(day)

export type BusinessDayResult = {
  /** Calendar days from the start to the result, signed. */
  calendarDays: number
  /** Holidays that fell on a workday and were skipped. */
  holidaysSkipped: readonly string[]
  result: CivilDate
}

/**
 * Moves `count` business days from `start`, forward or back. The start itself
 * never counts, so one business day after a Friday is the Monday, and one after
 * a Saturday is also the Monday. Zero returns the start unchanged, business day
 * or not.
 */
export const addBusinessDays = (start: CivilDate, count: number, calendar: BusinessCalendar): BusinessDayResult => {
  const from = epochDay(start)
  const step = count < 0 ? -1 : 1

  // Every week holds a workday, and it takes a holiday to use up a week's workdays,
  // so this many weeks always hold `count` business days.
  const weeks = Math.abs(count) + calendar.holidays.size
  const ahead = Array.from({ length: count === 0 ? 0 : weeks * 7 }, (_, i) => from + step * (i + 1))
  const end = ahead.filter((day) => isBusinessDay(calendar, day)).at(Math.abs(count) - 1) ?? from

  return {
    calendarDays: end - from,
    holidaysSkipped: ahead
      .slice(0, Math.abs(end - from))
      .filter((day) => isSkippedHoliday(calendar, day))
      .map((day) => formatCivilDate(fromEpochDay(day))),
    result: fromEpochDay(end),
  }
}

export type BusinessDayCount = {
  businessDays: number
  calendarDays: number
  /** Holidays inside the span that fell on a workday and weren't counted. */
  holidaysExcluded: readonly string[]
}

/**
 * Business days from `from` to `to`: the number you'd pass to addBusinessDays to
 * get from one to the other. `from` doesn't count and `to` does, so Monday to
 * Friday of one week is 4. Backwards spans count negative.
 */
export const businessDaysBetween = (
  from: CivilDate,
  to: CivilDate,
  calendar: BusinessCalendar,
): Either<TemporalError, BusinessDayCount> => {
  const start = epochDay(from)
  const end = epochDay(to)
  const span = end - start
  if (Math.abs(span) > MAX_SPAN_DAYS) {
    return fail(
      `Span too long: ${Math.abs(span)} days`,
      `Count across at most ${MAX_SPAN_DAYS} days (about 110 years) at a time.`,
    )
  }

  // Forward: the days after `from` up to and including `to`. Backward: the days
  // from `to` up to, but not including, `from`.
  const first = span >= 0 ? start + 1 : end
  const days = Array.from({ length: Math.abs(span) }, (_, i) => first + i)
  const counted = days.filter((day) => isBusinessDay(calendar, day)).length

  return Right({
    businessDays: span >= 0 ? counted : -counted,
    calendarDays: span,
    holidaysExcluded: days
      .filter((day) => isSkippedHoliday(calendar, day))
      .map((day) => formatCivilDate(fromEpochDay(day))),
  })
}
