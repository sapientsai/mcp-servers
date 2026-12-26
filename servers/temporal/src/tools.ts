import { Either } from "functype"
import type { ContentResult, SomaServerInstance } from "somamcp"
import { z } from "zod"

import { addBusinessDays, businessCalendar, businessDaysBetween, MAX_BUSINESS_DAYS, MAX_HOLIDAYS } from "./business.js"
import { dateFacts, dateFromInput, datePoint, formatCivilDate, weekdayName } from "./calendar.js"
import type { TemporalError } from "./clock.js"
import {
  addDuration,
  between,
  formatInZone,
  offsetInZone,
  parseDuration,
  parseInstant,
  validateTimezone,
} from "./clock.js"
import type { Participant } from "./meetings.js"
import { findMeetingTimes, MAX_DAYS, MAX_PARTICIPANTS, workingHours } from "./meetings.js"
import { dstState, findTimezones, MAX_ZONE_MATCHES, nextTransition } from "./zones.js"

// ── Result Helpers ────────────────────────────────────────────────────

const ok = (payload: unknown): ContentResult => ({
  content: [{ text: JSON.stringify(payload, null, 2), type: "text" }],
})

/**
 * Renders a TemporalError as a tool error. The hint is included deliberately:
 * an agent that gets "Unknown timezone" alone will guess again, while one that
 * is told the expected format usually corrects on the next call.
 */
const err = (error: TemporalError): ContentResult => ({
  content: [{ text: `${error.message}\n\n${error.hint}`, type: "text" }],
  isError: true,
})

/** Runs a tool that has nothing to wait for. A throw still rejects, as in an async function. */
const answer = (run: () => ContentResult): Promise<ContentResult> => Promise.resolve().then(run)

const UTC = "UTC"

const timezoneField = z
  .string()
  .optional()
  .describe("IANA timezone identifier, e.g. 'America/New_York'. Defaults to UTC.")

const workdaysField = z
  .array(z.number().int().min(1).max(7))
  .min(1)
  .max(7)
  .optional()
  .describe("ISO weekdays that are working days, 1 = Monday to 7 = Sunday. Defaults to [1, 2, 3, 4, 5].")

const holidaysField = z
  .array(z.string().max(30))
  .max(MAX_HOLIDAYS)
  .optional()
  .describe(
    "Dates that aren't business days, as YYYY-MM-DD. None are built in, because public holidays differ by country, region and employer.",
  )

const dateField = (what: string): z.ZodOptional<z.ZodString> =>
  z
    .string()
    .max(100)
    .optional()
    .describe(
      `${what}, as a calendar date (YYYY-MM-DD) or an ISO-8601 timestamp, whose date in \`timezone\` is used. Defaults to today in \`timezone\`.`,
    )

// ── Registration ──────────────────────────────────────────────────────

/**
 * Registers every temporal tool on a somamcp server.
 *
 * Runtime-agnostic on purpose: it takes the server instance rather than
 * creating one, so the Node entry point and the Cloudflare Worker entry point
 * register byte-identical tools. Nothing here touches `process`, the
 * filesystem, or any Node built-in.
 */
export const registerTemporalTools = (server: SomaServerInstance): void => {
  server.addTool({
    description:
      "Return the current time as an epoch, a UTC ISO-8601 timestamp, and the wall-clock time in a given timezone.",
    execute: ({ timezone }) =>
      answer(() => {
        const zone = timezone ?? UTC
        return validateTimezone(zone).fold(err, (tz) => {
          const now = new Date()
          return ok({
            epochMs: now.getTime(),
            iso: now.toISOString(),
            local: formatInZone(now, tz),
            offset: offsetInZone(now, tz),
            timezone: tz,
          })
        })
      }),
    name: "get_current_time",
    parameters: z.object({ timezone: timezoneField }),
  })

  server.addTool({
    description: "Render an ISO-8601 timestamp as wall-clock time in a target timezone.",
    execute: ({ isoTimestamp, sourceTimezone, targetTimezone }) =>
      answer(() =>
        validateTimezone(sourceTimezone ?? UTC)
          .flatMap((source) => parseInstant(isoTimestamp, source).map((date) => ({ date, source })))
          .flatMap(({ date, source }) => validateTimezone(targetTimezone).map((tz) => ({ date, source, tz })))
          .fold(err, ({ date, source, tz }) =>
            ok({
              input: isoTimestamp,
              iso: date.toISOString(),
              offset: offsetInZone(date, tz),
              rendered: formatInZone(date, tz),
              sourceTimezone: source,
              targetTimezone: tz,
            }),
          ),
      ),
    name: "convert_timezone",
    parameters: z.object({
      isoTimestamp: z.string().describe("ISO-8601 timestamp to convert, e.g. '2026-08-17T14:30:00Z'."),
      sourceTimezone: z
        .string()
        .optional()
        .describe(
          "IANA timezone used to interpret `isoTimestamp` when it carries no 'Z' or offset. Ignored otherwise. Defaults to UTC.",
        ),
      targetTimezone: z.string().describe("IANA timezone identifier to render in."),
    }),
  })

  server.addTool({
    description:
      "Add an ISO-8601 duration to a timestamp, in a timezone. Date units (Y/M/D) are calendar-aware: P1D across a DST boundary keeps the same wall-clock time the next day, and P1M on Jan 31 clamps to the end of February. Time units (H/M/S) are exact elapsed time, so PT24H really is 24 hours. Prefix the duration with '-' to subtract.",
    execute: ({ duration, isoTimestamp, timezone }) =>
      answer(() => {
        const zone = timezone ?? UTC
        return validateTimezone(zone)
          .flatMap((tz) => parseInstant(isoTimestamp, tz).map((date) => ({ date, tz })))
          .flatMap(({ date, tz }) => parseDuration(duration).map((parsed) => ({ date, parsed, tz })))
          .fold(err, ({ date, parsed, tz }) => {
            const result = addDuration(date, parsed, tz)
            return ok({
              duration,
              from: date.toISOString(),
              fromLocal: formatInZone(date, tz),
              local: formatInZone(result, tz),
              offset: offsetInZone(result, tz),
              result: result.toISOString(),
              timezone: tz,
            })
          })
      }),
    name: "add_duration",
    parameters: z.object({
      duration: z.string().describe("ISO-8601 duration, e.g. 'P1D', 'PT30M', 'P1Y2M3DT4H5M6S', or '-P1W'."),
      isoTimestamp: z.string().describe("ISO-8601 timestamp to shift."),
      timezone: z
        .string()
        .optional()
        .describe(
          "IANA timezone governing the arithmetic — calendar units are applied to this zone's wall clock, and a timestamp with no 'Z' or offset is read as wall-clock time here. Defaults to UTC.",
        ),
    }),
  })

  server.addTool({
    description:
      "Exact elapsed time between two ISO-8601 timestamps, broken into days/hours/minutes/seconds plus a human-readable summary. All components share one sign, so they sum correctly; `direction` is 'past', 'future', or 'same'.",
    execute: ({ from, timezone, to }) =>
      answer(() => {
        const zone = timezone ?? UTC
        return validateTimezone(zone)
          .flatMap((tz) => parseInstant(from, tz).map((start) => ({ start, tz })))
          .flatMap(({ start, tz }) => parseInstant(to, tz).map((end) => ({ end, start, tz })))
          .fold(err, ({ end, start }) =>
            ok({ from: start.toISOString(), to: end.toISOString(), ...between(start, end) }),
          )
      }),
    name: "time_between",
    parameters: z.object({
      from: z.string().describe("Start of the interval, as an ISO-8601 timestamp."),
      timezone: z
        .string()
        .optional()
        .describe("IANA timezone used to interpret timestamps that carry no 'Z' or offset. Defaults to UTC."),
      to: z.string().describe("End of the interval, as an ISO-8601 timestamp."),
    }),
  })

  server.addTool({
    description:
      "Calendar facts for a date: weekday, ISO week and week-year, day of the year, quarter, days in the month and year, and leap year. Also, in a timezone, the UTC offset, whether daylight saving time is on, and the next time the offset changes. Use it rather than working out a weekday or week number yourself.",
    execute: ({ date, timezone }) =>
      answer(() =>
        validateTimezone(timezone ?? UTC)
          .flatMap((tz) => datePoint(date, tz).map((point) => ({ ...point, tz })))
          .fold(err, ({ date: civil, instant, tz }) => {
            const dst = dstState(instant, tz)
            const change = nextTransition(instant, tz)
            return ok({
              ...dateFacts(civil),
              timezone: {
                at: instant.toISOString(),
                id: tz,
                isDst: dst.isDst,
                nextOffsetChange: change.fold(
                  () => null,
                  (transition) => transition,
                ),
                // True for a zone whose offset changes at all, including ones whose
                // 1 January and 1 July offsets match.
                observesDst: dst.observesDst || change.isSome(),
                offset: dst.offset,
                standardOffset: dst.standardOffset,
              },
            })
          }),
      ),
    name: "date_info",
    parameters: z.object({
      date: dateField("The date"),
      timezone: z
        .string()
        .optional()
        .describe(
          "IANA timezone for today's date, for reading a timestamp's date, and for the offset and daylight saving facts. Defaults to UTC.",
        ),
    }),
  })

  server.addTool({
    description:
      "Find times that fall inside every participant's working hours, each read on their own zone's wall clock, so weeks where zones change for daylight saving on different dates come out right. Returns each window in UTC and in every participant's local time. An empty list means no overlap.",
    execute: ({ days, minDurationMinutes, participants, startDate }) =>
      answer(() => {
        const parsed = participants.map((p) =>
          validateTimezone(p.timezone).flatMap((tz) =>
            workingHours(p.start ?? "09:00", p.end ?? "17:00").map((hours): Participant => ({
              hours,
              timezone: tz,
              workdays: p.workdays ?? [1, 2, 3, 4, 5],
            })),
          ),
        )
        return Either.sequence(parsed).fold(err, (people) => {
          const organizer = people.at(0)?.timezone ?? UTC
          return dateFromInput(startDate, organizer).fold(err, (start) =>
            ok({
              startDate: formatCivilDate(start),
              ...findMeetingTimes(people, start, days ?? 7, minDurationMinutes ?? 30),
            }),
          )
        })
      }),
    name: "find_meeting_times",
    parameters: z.object({
      days: z
        .number()
        .int()
        .min(1)
        .max(MAX_DAYS)
        .optional()
        .describe(`How many days to search, from startDate. Defaults to 7, at most ${MAX_DAYS}.`),
      minDurationMinutes: z
        .number()
        .int()
        .min(1)
        .max(1440)
        .optional()
        .describe("The shortest window worth returning, in minutes. Defaults to 30."),
      participants: z
        .array(
          z.object({
            end: z
              .string()
              .optional()
              .describe("End of their working day, as HH:MM on their wall clock. Defaults to 17:00."),
            start: z
              .string()
              .optional()
              .describe("Start of their working day, as HH:MM on their wall clock. Defaults to 09:00."),
            timezone: z.string().describe("Their IANA timezone, e.g. 'Europe/Berlin'."),
            workdays: workdaysField,
          }),
        )
        .min(1)
        .max(MAX_PARTICIPANTS)
        .describe(
          `The people, at most ${MAX_PARTICIPANTS}. The first one's zone sets the calendar the days are counted on.`,
        ),
      startDate: z
        .string()
        .optional()
        .describe("First day to search, as YYYY-MM-DD on the first participant's calendar. Defaults to today there."),
    }),
  })

  server.addTool({
    description:
      "Add or subtract business days from a date, skipping non-working weekdays and the holidays given. The start date never counts: one business day after a Friday is the Monday. Holidays aren't built in; pass the ones that apply.",
    execute: ({ date, days, holidays, timezone, workdays }) =>
      answer(() =>
        validateTimezone(timezone ?? UTC)
          .flatMap((tz) => dateFromInput(date, tz))
          .flatMap((start) => businessCalendar(holidays, workdays).map((calendar) => ({ calendar, start })))
          .fold(err, ({ calendar, start }) => {
            const moved = addBusinessDays(start, days, calendar)
            return ok({
              businessDays: days,
              calendarDays: moved.calendarDays,
              from: formatCivilDate(start),
              holidaysSkipped: moved.holidaysSkipped,
              result: formatCivilDate(moved.result),
              weekday: weekdayName(moved.result),
            })
          }),
      ),
    name: "add_business_days",
    parameters: z.object({
      date: dateField("The start date"),
      days: z
        .number()
        .int()
        .min(-MAX_BUSINESS_DAYS)
        .max(MAX_BUSINESS_DAYS)
        .describe("Business days to move; negative moves back."),
      holidays: holidaysField,
      timezone: z
        .string()
        .optional()
        .describe("IANA timezone for today's date and for reading a timestamp's date. Defaults to UTC."),
      workdays: workdaysField,
    }),
  })

  server.addTool({
    description:
      "Count business days between two dates: the number add_business_days would need to get from `from` to `to`. `from` doesn't count and `to` does, so Monday to Friday of one week is 4. Negative when `to` is earlier.",
    execute: ({ from, holidays, timezone, to, workdays }) =>
      answer(() =>
        validateTimezone(timezone ?? UTC)
          .flatMap((tz) =>
            dateFromInput(from, tz).flatMap((start) => dateFromInput(to, tz).map((end) => ({ end, start }))),
          )
          .flatMap(({ end, start }) =>
            businessCalendar(holidays, workdays).flatMap((calendar) =>
              businessDaysBetween(start, end, calendar).map((count) => ({ count, end, start })),
            ),
          )
          .fold(err, ({ count, end, start }) =>
            ok({ from: formatCivilDate(start), to: formatCivilDate(end), ...count }),
          ),
      ),
    name: "business_days_between",
    parameters: z.object({
      from: dateField("The start date"),
      holidays: holidaysField,
      timezone: z
        .string()
        .optional()
        .describe("IANA timezone for today's date and for reading a timestamp's date. Defaults to UTC."),
      to: z.string().max(100).describe("The end date, as YYYY-MM-DD or an ISO-8601 timestamp."),
      workdays: workdaysField,
    }),
  })

  server.addTool({
    description:
      "Find IANA timezones from a zone id, a city in an id ('Tokyo', 'new york'), an alias ('Kolkata'), or a zone name or abbreviation ('Eastern Time', 'India Standard Time', 'EST', 'CET'). It uses the runtime's zone list and has no list of cities, so a city that isn't in a zone id ('Boston') finds nothing: use the zone of the nearest large city. Abbreviations are ambiguous, so every match the runtime knows is returned, but it doesn't know them all: 'IST' finds India and Sri Lanka, not Ireland or Israel.",
    execute: ({ query }) =>
      answer(() => {
        const found = findTimezones(query, new Date())
        return ok({
          query,
          ...found,
          ...(found.total === 0
            ? {
                hint: "No zone matched. Try the nearest large city in a zone id (America/New_York for Boston), a region ('Pacific'), or a zone name ('Central European'). A fixed offset such as UTC+2 isn't a zone; Etc/GMT-2 is, with the sign reversed.",
              }
            : found.total > MAX_ZONE_MATCHES
              ? { hint: `Showing the first ${MAX_ZONE_MATCHES} of ${found.total}. Narrow the query to see the rest.` }
              : {}),
        })
      }),
    name: "find_timezone",
    parameters: z.object({
      query: z.string().min(1).max(100).describe("A zone id, city, zone name or abbreviation."),
    }),
  })
}
