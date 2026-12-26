import type { Either } from "functype"
import { Left, Right } from "functype"

import type { CivilDate } from "./calendar.js"
import { addDays, isoWeekday, weekdayName } from "./calendar.js"
import type { TemporalError } from "./clock.js"
import { civilInZone, civilToInstant, formatInZone } from "./clock.js"

// Finds the times that fall inside every participant's working hours, each in
// their own zone. Hours are read on each zone's own wall clock, so a week where
// one zone has changed for daylight saving and another hasn't comes out right.

const fail = (message: string, hint: string): Either<TemporalError, never> => Left({ hint, message })

export const MAX_PARTICIPANTS = 10
export const MAX_DAYS = 14
export const MAX_WINDOWS = 50

/** Working hours on a wall clock, in minutes after midnight. `end` may be 24:00. */
export type WorkingHours = {
  end: number
  start: number
}

export type Participant = {
  hours: WorkingHours
  timezone: string
  /** ISO weekdays they work: 1 is Monday, 7 is Sunday. */
  workdays: readonly number[]
}

const CLOCK = /^(\d{2}):(\d{2})$/

/** Parses `HH:MM` into minutes after midnight. `24:00` is the end of the day. */
export const parseClock = (value: string): Either<TemporalError, number> => {
  const match = CLOCK.exec(value.trim())
  const hint = "Use a 24-hour wall-clock time such as '09:00' or '17:30'. '24:00' is the end of the day."
  if (!match) return fail(`Invalid time of day: ${value}`, hint)
  const hours = Number(match[1])
  const minutes = Number(match[2])
  const valid = (hours < 24 && minutes < 60) || (hours === 24 && minutes === 0)
  return valid ? Right(hours * 60 + minutes) : fail(`Invalid time of day: ${value}`, hint)
}

export const workingHours = (start: string, end: string): Either<TemporalError, WorkingHours> =>
  parseClock(start).flatMap((from) =>
    parseClock(end).flatMap((to) =>
      from < to
        ? Right({ end: to, start: from })
        : fail(
            `Working hours end before they start: ${start}-${end}`,
            "Give hours within one day, such as '09:00' to '17:00'. Hours past midnight aren't supported.",
          ),
    ),
  )

type Interval = { end: number; start: number }

const at = (date: CivilDate, minutes: number, timezone: string): number =>
  civilToInstant({ ...date, hour: Math.floor(minutes / 60), minute: minutes % 60, second: 0 }, timezone).getTime()

/**
 * A participant's working intervals as UTC instants, for every local date that
 * can touch the range. Zones sit up to 26 hours apart, so two days either side.
 */
const workingIntervals = (participant: Participant, first: CivilDate, days: number): readonly Interval[] =>
  Array.from({ length: days + 4 }, (_, i) => addDays(first, i - 2))
    .filter((date) => participant.workdays.includes(isoWeekday(date)))
    .map((date) => ({
      end: at(date, participant.hours.end, participant.timezone),
      start: at(date, participant.hours.start, participant.timezone),
    }))

const intersect = (a: readonly Interval[], b: readonly Interval[]): readonly Interval[] =>
  a
    .flatMap((x) => b.map((y) => ({ end: Math.min(x.end, y.end), start: Math.max(x.start, y.start) })))
    .filter(({ end, start }) => start < end)
    .sort((x, y) => x.start - y.start)

/** Joins intervals that touch, so 00:00-24:00 on two days reads as one window. */
const mergeTouching = (intervals: readonly Interval[]): readonly Interval[] =>
  intervals.reduce<readonly Interval[]>((merged, next) => {
    const last = merged.at(-1)
    return last !== undefined && last.end >= next.start
      ? [...merged.slice(0, -1), { end: Math.max(last.end, next.end), start: last.start }]
      : [...merged, next]
  }, [])

export type MeetingWindow = {
  durationMinutes: number
  end: string
  local: ReadonlyArray<{ end: string; start: string; timezone: string; weekday: string }>
  start: string
}

export type MeetingSearch = {
  /** The search covers whole days on the first participant's calendar. */
  rangeEnd: string
  rangeStart: string
  /** Windows past MAX_WINDOWS are counted here but not listed. */
  total: number
  windows: readonly MeetingWindow[]
}

const wallClock = (instant: Date, timezone: string): string => formatInZone(instant, timezone).slice(0, 16)

/**
 * Times inside every participant's working hours, at least `minMinutes` long,
 * over `days` days starting on `startDate` in the first participant's zone. No
 * overlap is a result with no windows, not an error.
 */
export const findMeetingTimes = (
  participants: readonly Participant[],
  startDate: CivilDate,
  days: number,
  minMinutes: number,
): MeetingSearch => {
  const organizer = participants[0]?.timezone ?? "UTC"
  const range: Interval = {
    end: at(addDays(startDate, days), 0, organizer),
    start: at(startDate, 0, organizer),
  }

  const overlap = participants
    .map((participant) => workingIntervals(participant, startDate, days))
    .reduce((common, intervals) => intersect(common, intervals), [range])

  const windows = mergeTouching(overlap).filter(({ end, start }) => end - start >= minMinutes * 60_000)

  return {
    rangeEnd: new Date(range.end).toISOString(),
    rangeStart: new Date(range.start).toISOString(),
    total: windows.length,
    windows: windows.slice(0, MAX_WINDOWS).map(({ end, start }) => ({
      durationMinutes: Math.round((end - start) / 60_000),
      end: new Date(end).toISOString(),
      local: participants.map(({ timezone }) => ({
        end: wallClock(new Date(end), timezone),
        start: wallClock(new Date(start), timezone),
        timezone,
        weekday: weekdayName(civilInZone(new Date(start), timezone)),
      })),
      start: new Date(start).toISOString(),
    })),
  }
}
