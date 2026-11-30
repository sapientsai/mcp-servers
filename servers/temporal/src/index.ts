// Public library surface. Runtime-agnostic: importing this pulls in no Node
// built-ins, so it is safe from a Worker as well as from Node.

export type { BusinessCalendar, BusinessDayCount, BusinessDayResult } from "./business.js"
export { addBusinessDays, businessCalendar, businessDaysBetween } from "./business.js"
export type { CivilDate, DateFacts } from "./calendar.js"
export { dateFacts, isoWeek, parseCivilDate } from "./calendar.js"
export type { Duration, Elapsed, TemporalError } from "./clock.js"
export {
  addDuration,
  between,
  formatInZone,
  offsetInZone,
  parseDuration,
  parseInstant,
  validateTimezone,
} from "./clock.js"
export type { MeetingSearch, MeetingWindow, Participant, WorkingHours } from "./meetings.js"
export { findMeetingTimes, workingHours } from "./meetings.js"
export { registerTemporalTools } from "./tools.js"
export type { DstState, Transition, ZoneMatch } from "./zones.js"
export { dstState, findTimezones, nextTransition } from "./zones.js"

export const SERVER_NAME = "temporal-mcp-server"
// Generated from package.json so the version reported over the wire cannot
// drift from the published one. See scripts/sync-version.mjs.
export { SERVER_VERSION } from "./version.js"
export const INSTRUCTIONS =
  "Temporal tools: read the current time in any IANA timezone, convert timestamps between zones, " +
  "add or subtract ISO-8601 durations with calendar-aware month arithmetic, and measure elapsed time. " +
  "Look up a date's weekday, ISO week and daylight saving state, find meeting times across zones, " +
  "count and add business days, and find a zone's IANA id from a city, name or abbreviation. " +
  "Use these rather than working out weekdays, week numbers or offsets yourself."
