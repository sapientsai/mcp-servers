import type { Either } from "functype"
import { Left, Right } from "functype"

import type { TemporalError } from "./clock.js"
import { civilInZone, civilToInstant, daysInMonth, isLeapYear, parseInstant } from "./clock.js"

// Calendar dates with no time and no zone: the date a wall calendar shows.
// Everything here is plain arithmetic on the proleptic Gregorian calendar, so
// no answer depends on the host's zone or on Intl.

const fail = (message: string, hint: string): Either<TemporalError, never> => Left({ hint, message })

/** A calendar date with no time or zone attached. `month` is 1-12. */
export type CivilDate = {
  day: number
  month: number
  year: number
}

const MS_PER_DAY = 86_400_000

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/

const DATE_HINT = "Use a calendar date such as '2026-08-17' (YYYY-MM-DD)."

/** Parses `YYYY-MM-DD`, rejecting a month or day that doesn't exist. */
export const parseCivilDate = (value: string): Either<TemporalError, CivilDate> => {
  const match = ISO_DATE.exec(value.trim())
  if (!match) return fail(`Invalid ISO-8601 date: ${value}`, DATE_HINT)

  const [, year, month, day] = match
  const date: CivilDate = { day: Number(day), month: Number(month), year: Number(year) }
  if (date.year < 1) return fail(`Invalid ISO-8601 date: ${value}`, "Years start at 0001.")
  if (date.month < 1 || date.month > 12) return fail(`Invalid ISO-8601 date: ${value}`, "Month must be 01-12.")
  if (date.day < 1 || date.day > daysInMonth(date.year, date.month)) {
    return fail(`Invalid ISO-8601 date: ${value}`, `${year}-${month} has ${daysInMonth(date.year, date.month)} days.`)
  }
  return Right(date)
}

const dateOf = (instant: Date, timezone: string): CivilDate => {
  const { day, month, year } = civilInZone(instant, timezone)
  return { day, month, year }
}

/** A date, and the instant to read a zone's state at for it. */
export type DatePoint = {
  date: CivilDate
  instant: Date
}

/**
 * A date from a calendar date, a timestamp, or nothing for today, in a zone.
 *
 * - A calendar date is taken as written, with no zone shift, and read at noon
 *   on that date: a few zones skip midnight when daylight saving starts.
 * - A timestamp gives the date its instant shows on the wall clock in
 *   `timezone`, so `2026-08-17T02:00:00Z` is the 16th in New York.
 * - Nothing gives today in `timezone`, read now.
 */
export const datePoint = (value: string | undefined, timezone: string): Either<TemporalError, DatePoint> => {
  if (value === undefined) {
    const now = new Date()
    return Right({ date: dateOf(now, timezone), instant: now })
  }
  if (ISO_DATE.test(value.trim())) {
    return parseCivilDate(value).map((date) => ({
      date,
      instant: civilToInstant({ ...date, hour: 12, minute: 0, second: 0 }, timezone),
    }))
  }
  return parseInstant(value, timezone)
    .map((instant) => ({ date: dateOf(instant, timezone), instant }))
    .mapLeft((error) => ({
      hint: `${DATE_HINT} An ISO-8601 timestamp also works: its date in the given timezone is used.`,
      message: error.message,
    }))
}

/** The date alone, from a calendar date, a timestamp, or nothing for today. See datePoint. */
export const dateFromInput = (value: string | undefined, timezone: string): Either<TemporalError, CivilDate> =>
  datePoint(value, timezone).map(({ date }) => date)

/** Days since 1970-01-01. setUTCFullYear, not Date.UTC, which reads years 0-99 as 1900-1999. */
export const epochDay = (date: CivilDate): number => {
  const instant = new Date(0)
  instant.setUTCFullYear(date.year, date.month - 1, date.day)
  return Math.round(instant.getTime() / MS_PER_DAY)
}

export const fromEpochDay = (day: number): CivilDate => {
  const instant = new Date(day * MS_PER_DAY)
  return { day: instant.getUTCDate(), month: instant.getUTCMonth() + 1, year: instant.getUTCFullYear() }
}

export const addDays = (date: CivilDate, days: number): CivilDate => fromEpochDay(epochDay(date) + days)

/** ISO weekday of a day number: 1 is Monday, 7 is Sunday. 1970-01-01 was a Thursday. */
export const isoWeekdayOfEpochDay = (day: number): number => ((((day + 3) % 7) + 7) % 7) + 1

export const isoWeekday = (date: CivilDate): number => isoWeekdayOfEpochDay(epochDay(date))

export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const

export const weekdayName = (date: CivilDate): string => WEEKDAYS[isoWeekday(date) - 1] ?? ""

const pad = (value: number, width: number): string => String(value).padStart(width, "0")

export const formatCivilDate = (date: CivilDate): string =>
  `${pad(date.year, 4)}-${pad(date.month, 2)}-${pad(date.day, 2)}`

export const dayOfYear = (date: CivilDate): number =>
  epochDay(date) - epochDay({ day: 1, month: 1, year: date.year }) + 1

/**
 * ISO-8601 week and week-numbering year. A week belongs to the year that holds
 * its Thursday, so 2024-12-30 is in week 1 of 2025, and 2027-01-01 is in week 53
 * of 2026.
 */
export const isoWeek = (date: CivilDate): { week: number; year: number } => {
  const thursday = addDays(date, 4 - isoWeekday(date))
  return { week: Math.floor((dayOfYear(thursday) - 1) / 7) + 1, year: thursday.year }
}

export type DateFacts = {
  date: string
  dayOfYear: number
  daysInMonth: number
  daysInYear: number
  isLeapYear: boolean
  /** 1 is Monday, 7 is Sunday. */
  isoWeekday: number
  isoWeek: number
  /** The year the ISO week belongs to, which differs from `date`'s year in the first and last days of some years. */
  isoWeekYear: number
  quarter: number
  weekday: string
}

/** Calendar facts that need no zone. */
export const dateFacts = (date: CivilDate): DateFacts => {
  const week = isoWeek(date)
  return {
    date: formatCivilDate(date),
    dayOfYear: dayOfYear(date),
    daysInMonth: daysInMonth(date.year, date.month),
    daysInYear: isLeapYear(date.year) ? 366 : 365,
    isLeapYear: isLeapYear(date.year),
    isoWeek: week.week,
    isoWeekYear: week.year,
    isoWeekday: isoWeekday(date),
    quarter: Math.ceil(date.month / 3),
    weekday: weekdayName(date),
  }
}
