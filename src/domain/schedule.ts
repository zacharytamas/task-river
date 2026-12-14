import { Schema } from 'effect'

import { window } from '#domain/time.ts'
import type { LocalDate } from '#domain/time.ts'

const clock = Schema.String.check(
  Schema.isPattern(/^(?:[01]\d|2[0-3]):[0-5]\d$/u)
)
const range = Schema.Tuple([clock, clock])
type Range = typeof range.Type
const definition = Schema.Struct({
  name: Schema.NonEmptyString,
  ranges: Schema.NonEmptyArray(range),
})
interface Schedule {
  readonly name: string
  readonly ranges: readonly Range[]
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
    Schema.decodeUnknownSync(Schema.Record(Schema.String, definition))(raw)
  )
  const catalog = new Map<string, Schedule>()
  for (const [id, schedule] of entries) {
    if (
      !id.trim() ||
      !schedule.name.trim() ||
      schedule.ranges.some(([start, end]) => start >= end)
    ) {
      throw new Error(
        `Invalid schedule "${id}". Provide a name and increasing clock ranges.`
      )
    }
    catalog.set(id, { name: schedule.name, ranges: merge(schedule.ranges) })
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

export const availability = (
  catalog: ScheduleCatalog,
  ids: readonly string[]
) => {
  let ranges: Range[] = [planningHours]
  const names: string[] = []
  for (const id of new Set(ids)) {
    const schedule = catalog.get(id)
    if (!schedule) {
      throw new Error(`Unknown schedule "${id}".`)
    }
    names.push(schedule.name)
    ranges = intersect(ranges, schedule.ranges)
  }
  names.sort()
  return {
    names,
    on: (day: LocalDate) =>
      ranges.map(([start, end]) => window(day, start, end)),
  }
}

/** Resolve each distinct combination once, regardless of provider order. */
export const scheduleKey = (ids: readonly string[]) =>
  JSON.stringify([...new Set(ids)].toSorted())
