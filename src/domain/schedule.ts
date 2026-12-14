import { DateTime, Schema } from 'effect'

import type { Action, ActionId } from '#domain/task.ts'
import { window } from '#domain/time.ts'
import type { LocalDate } from '#domain/time.ts'

const clock = Schema.String.check(
  Schema.isPattern(/^(?:[01]\d|2[0-3]):[0-5]\d$/u)
)
const range = Schema.Tuple([clock, clock])
type Range = typeof range.Type
/** In `Date#getUTCDay` order, so a weekday number indexes the week table. */
const weekdaysByIndex = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
] as const
const definition = Schema.Struct({
  name: Schema.NonEmptyString,
  ranges: Schema.NonEmptyArray(range),
  rangesByDay: Schema.optionalKey(
    Schema.Record(
      Schema.Literals(weekdaysByIndex),
      Schema.optionalKey(Schema.Array(range))
    )
  ),
})
const decodeDefinitions = Schema.decodeUnknownSync(
  Schema.Record(Schema.String, definition)
)
interface Schedule {
  readonly name: string
  readonly week: readonly (readonly Range[])[]
}
export type ScheduleCatalog = ReadonlyMap<string, Schedule>
export const planningHours: Range = ['06:00', '23:00']

const merge = (ranges: readonly Range[]) => {
  const result: Range[] = []
  for (const [start, end] of ranges.toSorted(([a], [b]) =>
    a.localeCompare(b)
  )) {
    const last = result.at(-1)
    if (!last || start > last[1]) {
      result.push([start, end])
    } else if (end > last[1]) {
      result[result.length - 1] = [last[0], end]
    }
  }
  return result
}

export const scheduleCatalog = (raw: unknown): ScheduleCatalog => {
  const entries = Object.entries(
    decodeDefinitions(raw, { onExcessProperty: 'error' })
  )
  const catalog = new Map<string, Schedule>()
  for (const [id, { name, ranges, rangesByDay = {} }] of entries) {
    if (
      !id.trim() ||
      !name.trim() ||
      [ranges, ...Object.values(rangesByDay)]
        .flat()
        .some(([start, end]) => start >= end)
    ) {
      throw new Error(
        `Invalid schedule "${id}". Provide a name and increasing clock ranges.`
      )
    }
    const defaults = merge(ranges)
    const week = weekdaysByIndex.map((day) => {
      const override = rangesByDay[day]
      return override ? merge(override) : defaults
    })
    catalog.set(id, { name, week })
  }
  return catalog
}

const intersect = (left: readonly Range[], right: readonly Range[]) => {
  const result: Range[] = []
  for (const [a, b] of left) {
    for (const [c, d] of right) {
      const start = a > c ? a : c
      const end = b < d ? b : d
      if (start < end) {
        result.push([start, end])
      }
    }
  }
  return result
}

const weekdayOf = (day: LocalDate) =>
  DateTime.getPartUtc(DateTime.makeUnsafe(day), 'weekDay')

const resolve = (
  days: readonly LocalDate[],
  catalog: ScheduleCatalog,
  ids: readonly string[]
) => {
  let week: Range[][] = weekdaysByIndex.map(() => [planningHours])
  const names: string[] = []
  for (const id of new Set(ids)) {
    const schedule = catalog.get(id)
    if (!schedule) {
      throw new Error(`Unknown schedule "${id}".`)
    }
    names.push(schedule.name)
    week = week.map((ranges, i) => intersect(ranges, schedule.week[i] ?? []))
  }
  names.sort()
  const daily = days.map((day) => ({
    day,
    ranges: (week[weekdayOf(day)] ?? []).map(([start, end]) =>
      window(day, start, end)
    ),
  }))
  const windows = daily.flatMap((d) =>
    d.ranges.map((r) => ({
      start: DateTime.toEpochMillis(r.start),
      end: DateTime.toEpochMillis(r.end),
    }))
  )
  return {
    names,
    daily,
    windows,
    label: names.join(' and ') || 'Daytime',
    conflict: week.every((ranges) => ranges.length === 0),
    minutes: windows.reduce((total, w) => total + w.end - w.start, 0) / 60_000,
  }
}

export type Availability = ReturnType<typeof resolve>

/** Resolve each distinct assignment once for the entire planning run. */
export const resolveSchedules = (
  catalog: ScheduleCatalog,
  actions: readonly Action[],
  days: readonly LocalDate[]
) => {
  const groups = new Map<string, Availability>()
  const byId = new Map<ActionId, Availability>()
  const groupFor = (ids: readonly string[]) => {
    const key = JSON.stringify([...new Set(ids)].toSorted())
    const cached = groups.get(key)
    if (cached) {
      return cached
    }
    const value = resolve(days, catalog, ids)
    groups.set(key, value)
    return value
  }
  groupFor([])
  for (const a of actions) {
    byId.set(a.id, groupFor(a.scheduleIds))
  }
  const scheduleFor = ({ id }: Action) => {
    const value = byId.get(id)
    if (!value) {
      throw new Error(`Missing availability for ${id}`)
    }
    return value
  }
  return { groups: [...groups.values()], scheduleFor }
}
export type ResolvedSchedules = ReturnType<typeof resolveSchedules>
