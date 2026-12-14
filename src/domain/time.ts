import { DateTime, Option, Schema } from 'effect'

export const zone = DateTime.zoneMakeNamedUnsafe('America/New_York')

export const LocalDate = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/u)
).pipe(Schema.brand('LocalDate'))
export type LocalDate = typeof LocalDate.Type

/** A half-open span of real time, [start, end). */
export const Interval = Schema.Struct({
  start: Schema.DateTimeUtc,
  end: Schema.DateTimeUtc,
})
export type Interval = typeof Interval.Type

export const contains = ({ start, end }: Interval, time: DateTime.Utc) =>
  DateTime.Order(start, time) <= 0 && DateTime.Order(time, end) < 0

export const byStart = (a: Interval, b: Interval) =>
  DateTime.Order(a.start, b.start)

export const localDate = (t: DateTime.DateTime): LocalDate =>
  LocalDate.make(DateTime.formatIsoDate(DateTime.setZone(t, zone)))

export const addDays = (d: LocalDate, days: number): LocalDate =>
  LocalDate.make(
    DateTime.formatIsoDateUtc(DateTime.add(DateTime.makeUnsafe(d), { days }))
  )

/**
 * The instant a wall-clock time names in `timeZone`. A time skipped by a
 * daylight-saving jump resolves later and a repeated time resolves earlier.
 */
export const wallClock = (
  wall: string,
  timeZone: DateTime.TimeZone = zone
): Option.Option<DateTime.Utc> =>
  DateTime.makeZoned(wall, { timeZone, adjustForTimeZone: true }).pipe(
    Option.map(DateTime.toUtc)
  )

export const midnight = (day: LocalDate) =>
  Option.getOrThrow(wallClock(`${day}T00:00:00`))

/** The span between two local clock times on `day`, e.g. `window(d, '06:00', '23:00')`. */
export const window = (day: LocalDate, from: string, to: string): Interval => ({
  start: Option.getOrThrow(wallClock(`${day}T${from}:00`)),
  end: Option.getOrThrow(wallClock(`${day}T${to}:00`)),
})
