import type { Option } from "functype"
import { Map, None, Set, Some } from "functype"

import { cachedFormatter, civilInZone, offsetInZone, offsetMinutesInZone, validateTimezone } from "./clock.js"

// What the runtime's own tz database can tell us about a zone: its offset over
// time, its daylight-saving state and its display names. There is no table here
// to go stale; every answer comes from Intl.

const MS_PER_DAY = 86_400_000

/** Reads a zone's UTC offset, in minutes, at any instant. clock.ts caches the formatter it reads with. */
export const offsetReader =
  (timezone: string): ((date: Date) => number) =>
  (date) =>
    offsetMinutesInZone(date, timezone)

const formatMinutes = (minutes: number): string => {
  const abs = Math.abs(minutes)
  return `${minutes < 0 ? "-" : "+"}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`
}

/** The zone's offsets on 1 January and 1 July of the zone's local year at `date`, read at noon UTC. */
const yearOffsets = (
  date: Date,
  timezone: string,
  offsetAt: (date: Date) => number,
): { january: number; july: number } => {
  const { year } = civilInZone(date, timezone)
  const at = (month: number): Date => {
    const instant = new Date(0)
    instant.setUTCFullYear(year, month, 1)
    instant.setUTCHours(12)
    return instant
  }
  return { january: offsetAt(at(0)), july: offsetAt(at(6)) }
}

export type DstState = {
  /** True when the zone's offset at the instant is ahead of its standard offset. */
  isDst: boolean
  /**
   * True when the zone's 1 January and 1 July offsets differ in that year. A
   * zone that changes offset some other way (Casablanca around Ramadan) reads
   * false here; date_info also checks for a change in the coming year.
   */
  observesDst: boolean
  offset: string
  standardOffset: string
}

/**
 * Whether daylight saving is on at an instant. A zone's standard offset is taken
 * to be the smaller of its 1 January and 1 July offsets that year, which holds
 * in both hemispheres. A zone that changed its standard offset during the year
 * can be misread, and Intl gives no way to tell.
 */
export const dstState = (date: Date, timezone: string): DstState => {
  const offsetAt = offsetReader(timezone)
  const { january, july } = yearOffsets(date, timezone, offsetAt)
  const standard = Math.min(january, july)
  const now = offsetAt(date)
  return {
    isDst: january !== july && now > standard,
    observesDst: january !== july,
    offset: formatMinutes(now),
    standardOffset: formatMinutes(standard),
  }
}

export type Transition = {
  /** The first instant on the new offset, as ISO-8601 UTC. */
  at: string
  offsetAfter: string
  offsetBefore: string
}

/** Days ahead the transition search looks: a full year finds the next change in any zone that has one. */
export const TRANSITION_HORIZON_DAYS = 400

/**
 * The next time the zone's UTC offset changes after `from`, within the horizon.
 * Intl has no transition API, so this samples the offset once a day, then
 * bisects the day the offset changed to the second. Two changes inside one day
 * would be read as one; no zone in use does that.
 */
export const nextTransition = (
  from: Date,
  timezone: string,
  horizonDays = TRANSITION_HORIZON_DAYS,
): Option<Transition> => {
  const offsetAt = offsetReader(timezone)
  const start = Math.floor(from.getTime() / 1000) * 1000
  const before = offsetAt(new Date(start))

  const day = Array.from({ length: horizonDays }, (_, i) => i + 1).find(
    (i) => offsetAt(new Date(start + i * MS_PER_DAY)) !== before,
  )
  if (day === undefined) return None()

  // Bisect on whole seconds: `low` is on the old offset, `high` on the new one.
  const bisect = (low: number, high: number): number => {
    if (high - low <= 1) return high
    const mid = Math.floor((low + high) / 2)
    return offsetAt(new Date(mid * 1000)) === before ? bisect(mid, high) : bisect(low, mid)
  }
  const changed = bisect((start + (day - 1) * MS_PER_DAY) / 1000, (start + day * MS_PER_DAY) / 1000)
  const at = new Date(changed * 1000)
  return Some({ at: at.toISOString(), offsetAfter: formatMinutes(offsetAt(at)), offsetBefore: formatMinutes(before) })
}

// ── Lookup ────────────────────────────────────────────────────────────

/** A zone's display names, from the runtime's ICU data. */
const NAME_STYLES = [
  { locale: "en-US", style: "long" },
  { locale: "en-US", style: "longGeneric" },
  { locale: "en-US", style: "short" },
  { locale: "en-US", style: "shortGeneric" },
  // ICU keeps most abbreviations under the locale that uses them: en-GB has the
  // European ones (CET, CEST, BST, EET, WET), en-IN has IST, and en-AU has AEST,
  // ACST and AWST. en-US alone shows "GMT+1" for Paris.
  { locale: "en-GB", style: "short" },
  { locale: "en-IN", style: "short" },
  { locale: "en-AU", style: "short" },
] as const

const isOffsetName = (name: string): boolean => /^gmt[+-]/i.test(name)

const nameOf = (format: Intl.DateTimeFormat, date: Date): string =>
  format.formatToParts(date).find((part) => part.type === "timeZoneName")?.value ?? ""

/** Every name a zone goes by in winter and summer, lowercased, with the GMT±n fallbacks left out. */
const namesOf = (timezone: string): readonly string[] => {
  const january = new Date(Date.UTC(2026, 0, 15, 12))
  const july = new Date(Date.UTC(2026, 6, 15, 12))
  const names = NAME_STYLES.flatMap(({ locale, style }) => {
    const format = new Intl.DateTimeFormat(locale, { timeZone: timezone, timeZoneName: style })
    return [nameOf(format, january), nameOf(format, july)]
  })
  // Drop the GMT±n fallbacks before normalizing, which would turn "GMT-5" into "gmt 5".
  return Set(names.filter((name) => name !== "" && !isOffsetName(name)).map((name) => normalize(name))).toArray()
}

/**
 * The runtime's zone list with every zone's names, built on the first lookup
 * and kept for the life of the isolate. Building it costs a few hundred
 * milliseconds of CPU once; a lookup after that costs a few, more for a broad query.
 */
const nameIndex: { entries?: ReadonlyArray<{ id: string; names: readonly string[] }> } = {}

const zoneIndex = (): ReadonlyArray<{ id: string; names: readonly string[] }> => {
  nameIndex.entries ??= (typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : []).map(
    (id) => ({ id, names: namesOf(id) }),
  )
  return nameIndex.entries
}

/** The zone list's id regions, used to try a bare city as `<Region>/<City>`. */
const REGIONS = [
  "Africa",
  "America",
  "Antarctica",
  "Arctic",
  "Asia",
  "Atlantic",
  "Australia",
  "Europe",
  "Indian",
  "Pacific",
] as const

const normalize = (value: string): string =>
  value
    .trim()
    .toLowerCase()
    .replace(/[_\-\s/]+/g, " ")

const titleCase = (value: string): string =>
  value
    .trim()
    .split(/[_\s]+/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join("_")

export type ZoneMatch = {
  /** The zone's abbreviation now, or its GMT±n form where ICU has none. */
  abbreviation: string
  id: string
  /**
   * How the query matched, best first: the id itself, an alias the runtime
   * accepts but doesn't list, the city in the id, one of the zone's names or
   * abbreviations, a whole word of the id or a name, or part of one.
   */
  matchedBy: "alias" | "city" | "id" | "name" | "part of id" | "part of name" | "word in id" | "word in name"
  name: string
  observesDst: boolean
  offset: string
}

export const MAX_ZONE_MATCHES = 25

const describeZone = (id: string, matchedBy: ZoneMatch["matchedBy"], at: Date): ZoneMatch => {
  const named = (locale: string, style: "long" | "short"): string =>
    nameOf(
      cachedFormatter(
        `name|${locale}|${style}|${id}`,
        () => new Intl.DateTimeFormat(locale, { timeZone: id, timeZoneName: style }),
      ),
      at,
    )
  const abbreviations = (["en-US", "en-GB", "en-IN", "en-AU"] as const).map((locale) => named(locale, "short"))
  return {
    abbreviation: abbreviations.find((name) => !isOffsetName(name)) ?? abbreviations.at(0) ?? "",
    id,
    matchedBy,
    name: named("en-US", "long"),
    observesDst: dstState(at, id).observesDst,
    offset: offsetInZone(at, id),
  }
}

const hasWord = (text: string, q: string): boolean => ` ${text} `.includes(` ${q} `)

/** The best way an indexed zone matches the query, or none. */
const matchOf = (
  { id, names }: { id: string; names: readonly string[] },
  q: string,
): Option<ZoneMatch["matchedBy"]> => {
  const idText = normalize(id)
  const city = normalize(id.split("/").at(-1) ?? "")
  // A query under four letters is an abbreviation or a short word, and matches
  // only whole: "est" mustn't find Budapest or Eastern Standard Time.
  const partial = q.length >= 4
  if (city === q) return Some("city")
  if (names.includes(q)) return Some("name")
  if (names.some((name) => hasWord(name, q))) return Some("word in name")
  if (hasWord(idText, q)) return Some("word in id")
  if (partial && idText.includes(q)) return Some("part of id")
  if (partial && names.some((name) => name.includes(q))) return Some("part of name")
  return None()
}

const RANK: Record<ZoneMatch["matchedBy"], number> = {
  alias: 1,
  city: 2,
  id: 0,
  name: 3,
  "part of id": 6,
  "part of name": 7,
  // A bare region word ("pacific") names a time ("Pacific Time") more often than an id region.
  "word in id": 5,
  "word in name": 4,
}

/**
 * Zones matching a free-text query, from the runtime's own zone list and names,
 * best match first.
 *
 * It matches an IANA id ("Asia/Tokyo"), an id's city ("Tokyo", "new york"), an
 * alias the runtime accepts but doesn't list ("Kolkata" for Asia/Kolkata), and a
 * zone's names ("Eastern Time", "India Standard Time", "EST", "CET"). It has no
 * list of cities, so a city that isn't in an id ("Boston") matches nothing.
 * Abbreviations are ambiguous ("CST" is used from Canada to Costa Rica, with and
 * without daylight saving), so every match ICU knows is returned, never a pick.
 * ICU doesn't know them all: it has IST for India but not for Dublin or Israel.
 *
 * ICU also accepts old three-letter ids such as "BST", which it reads as
 * Bangladesh, so a query counts as an id only if it has a "/" or is UTC or GMT.
 */
export const findTimezones = (query: string, at: Date): { matches: readonly ZoneMatch[]; total: number } => {
  const q = normalize(query)
  if (q === "") return { matches: [], total: 0 }

  const index = zoneIndex()
  const listed = Map(index.map(({ id }): [string, string] => [id.toLowerCase(), id]))

  // An id comes back in its listed spelling, or the runtime's canonical one
  // ("utc" is UTC), never as typed.
  const looksLikeId = query.includes("/") || q === "utc" || q === "gmt"
  const exact = looksLikeId
    ? validateTimezone(query.trim()).fold(
        () => [],
        (id): ReadonlyArray<[string, ZoneMatch["matchedBy"]]> => [
          [
            listed
              .get(id.toLowerCase())
              .getOrElse(() => new Intl.DateTimeFormat("en-US", { timeZone: id }).resolvedOptions().timeZone),
            "id",
          ],
        ],
      )
    : []

  // An alias is an id the runtime accepts but doesn't list, such as Asia/Kolkata
  // where the list has Asia/Calcutta. A listed one is found by its city below.
  const aliases = looksLikeId
    ? []
    : REGIONS.map((region) => `${region}/${titleCase(query)}`)
        .filter((id) => !listed.has(id.toLowerCase()) && validateTimezone(id).isRight())
        .map((id): [string, ZoneMatch["matchedBy"]] => [id, "alias"])

  const indexed = index.flatMap((entry): ReadonlyArray<[string, ZoneMatch["matchedBy"]]> =>
    matchOf(entry, q)
      .map((matchedBy): [string, ZoneMatch["matchedBy"]] => [entry.id, matchedBy])
      .toArray(),
  )

  const seen = new globalThis.Set<string>()
  const unique = exact
    .concat(aliases, indexed)
    .sort(([a, x], [b, y]) => RANK[x] - RANK[y] || a.localeCompare(b))
    .filter(([id]) => {
      const key = id.toLowerCase()
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })

  return {
    matches: unique.slice(0, MAX_ZONE_MATCHES).map(([id, matchedBy]) => describeZone(id, matchedBy, at)),
    total: unique.length,
  }
}
