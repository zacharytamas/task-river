import { DateTime, Option, Schema } from 'effect'

import {
  STABILITY_DAYS,
  dayWindow,
  eveningWindow,
  onStep,
  Placement,
  PLANNING_DAYS,
  plan,
  planningDays,
} from '#domain/plan.ts'
import type { PlanInput } from '#domain/plan.ts'
import { ActionId } from '#domain/task.ts'
import type { Action } from '#domain/task.ts'
import { addDays, byStart, LocalDate, localDate } from '#domain/time.ts'
import type { Interval } from '#domain/time.ts'

/** A window with work in it is TIGHT when less usable time than this is left. */
export const TIGHT_MINUTES = 30
/** The what-if: unestimated tasks take this long instead of the default. */
export const SCENARIO_MINUTES = 10
/** An opening shorter than the smallest default block can't hold any task. */
export const USABLE_MINUTES = 5

export const Signal = Schema.Literals(['ROOM', 'TIGHT', 'SLIPPING'])
export type Signal = typeof Signal.Type

/** An upcoming deadline the plan does not meet. */
export const Miss = Schema.TaggedUnion({
  /** Planned, but finishing after the due time. */
  Late: { id: ActionId, due: Schema.DateTimeUtc, finish: Schema.DateTimeUtc },
  /** Not planned to finish at all; `placement` says why. */
  NoFinish: { id: ActionId, due: Schema.DateTimeUtc, placement: Placement },
})
export type Miss = typeof Miss.Type

export const WindowPressure = Schema.Struct({
  day: LocalDate,
  window: Schema.Literals(['day', 'evening']),
  /** Usable free minutes left in the window. */
  freeMinutes: Schema.Int,
  /** The longest single opening left in the window. */
  largestMinutes: Schema.Int,
  /** Task blocks in the window, including the one in progress. */
  blocks: Schema.Int,
  tight: Schema.Boolean,
})
export type WindowPressure = typeof WindowPressure.Type

export const Pressure = Schema.Struct({
  signal: Signal,
  /** Upcoming deadlines the plan misses. These make the signal SLIPPING. */
  misses: Schema.Array(Miss),
  /** Work already past due, kept apart from newly threatened deadlines. */
  overdue: Schema.Array(
    Schema.Struct({
      id: ActionId,
      due: Schema.DateTimeUtc,
      placement: Placement,
    })
  ),
  /** Tasks with no slot anywhere in the planning window. */
  noSlot: Schema.Array(ActionId),
  /** Today's and tomorrow's daytime and evening windows that are not over yet. */
  windows: Schema.Array(WindowPressure),
  /** A scenario, not a forecast: what changes if unestimated tasks run long. */
  scenario: Schema.Struct({
    defaultMinutes: Schema.Int,
    /** Scheduled blocks whose length is the default, not an estimate. */
    unestimated: Schema.Int,
    /** Deadlines missed only in the scenario. */
    misses: Schema.Array(Miss),
    /** Scheduled work that would move to a later day. */
    pushedOut: Schema.Array(ActionId),
  }),
})
export type Pressure = typeof Pressure.Type

type Placements = ReadonlyMap<ActionId, Placement>

const MINUTE = 60_000
const ms = DateTime.toEpochMillis
const minutes = (n: number) => Math.floor(n / MINUTE)

const blockOf = (p: Placement | undefined): Interval | undefined =>
  p !== undefined && 'block' in p ? p.block : undefined

const findMisses = (
  actions: readonly Action[],
  placements: Placements,
  now: number,
  lastDay: LocalDate
): Miss[] =>
  actions.flatMap((a): Miss[] => {
    const due = Option.getOrUndefined(a.effectiveDueDate)
    const placement = placements.get(a.id)
    if (due === undefined || placement === undefined || ms(due) < now) {
      return []
    }
    const finish =
      placement._tag === 'Group' ? placement.finish : blockOf(placement)?.end
    if (finish !== undefined) {
      return ms(finish) > ms(due)
        ? [{ _tag: 'Late', id: a.id, due, finish }]
        : []
    }
    return localDate(due) <= lastDay
      ? [{ _tag: 'NoFinish', id: a.id, due, placement }]
      : []
  })

/** Free time in a window, given bookings sorted by start time. */
export const usableOpenings = (
  { start, end }: Interval,
  sorted: readonly Interval[]
) => {
  const gaps: Interval[] = []
  let cursor = onStep(ms(start))
  for (const item of sorted) {
    if (ms(item.start) >= ms(end)) {
      break
    }
    if (ms(item.start) - cursor >= USABLE_MINUTES * MINUTE) {
      gaps.push({ start: DateTime.makeUnsafe(cursor), end: item.start })
    }
    cursor = Math.max(cursor, onStep(ms(item.end)))
  }
  if (ms(end) - cursor >= USABLE_MINUTES * MINUTE) {
    gaps.push({ start: DateTime.makeUnsafe(cursor), end })
  }
  return gaps
}

const windowPressure = (
  input: PlanInput,
  placements: Placements,
  needsRoom: (kind: WindowPressure['window']) => boolean
) => {
  const blocks = [...placements.values()]
    .map(blockOf)
    .filter((b) => b !== undefined)
  const occupied = [...input.busy, ...blocks].toSorted(byStart)
  return planningDays(input.now)
    .slice(0, STABILITY_DAYS)
    .flatMap((day) =>
      (['day', 'evening'] as const).map((kind) => {
        const w = kind === 'day' ? dayWindow(day) : eveningWindow(day)
        return {
          day,
          kind,
          start: DateTime.max(input.now, w.start),
          end: w.end,
        }
      })
    )
    .filter(({ start, end }) => ms(start) < ms(end))
    .map(({ day, kind, start, end }): WindowPressure => {
      const inside = (i: Interval) =>
        ms(i.start) < ms(end) && ms(i.end) > ms(start)
      const gaps = usableOpenings({ start, end }, occupied).map((gap) =>
        minutes(ms(gap.end) - ms(gap.start))
      )
      const count = blocks.filter(inside).length
      const freeMinutes = gaps.reduce((a, b) => a + b, 0)
      const matters = count > 0 || needsRoom(kind)
      return {
        day,
        window: kind,
        freeMinutes,
        largestMinutes: Math.max(0, ...gaps),
        blocks: count,
        tight: matters && freeMinutes < TIGHT_MINUTES,
      }
    })
}

const pushedOut = (base: Placements, scenario: Placements) =>
  [...base].flatMap(([id, p]) => {
    if (p._tag !== 'Scheduled') {
      return []
    }
    const moved = blockOf(scenario.get(id))
    const delayed =
      moved === undefined || localDate(moved.start) > localDate(p.block.start)
    return delayed ? [id] : []
  })

const signalOf = (
  misses: Miss[],
  windows: WindowPressure[],
  noSlot: ActionId[],
  scenario: { misses: Miss[]; pushedOut: ActionId[] }
): Signal => {
  if (misses.length > 0) {
    return 'SLIPPING'
  }
  const tight =
    windows.some((w) => w.tight) ||
    noSlot.length > 0 ||
    scenario.misses.length > 0 ||
    scenario.pushedOut.length > 0
  return tight ? 'TIGHT' : 'ROOM'
}

/** How much room the plan leaves, and what threatens it. */
export const assess = (
  input: PlanInput,
  base: Placements = plan(input)
): Pressure => {
  const now = ms(input.now)
  const lastDay = addDays(localDate(input.now), PLANNING_DAYS - 1)
  const actions = new Map(input.actions.map((a) => [a.id, a]))
  const misses = findMisses(input.actions, base, now, lastDay)

  const noSlotReasons = [...base].flatMap(([id, p]) =>
    p._tag === 'Unplaceable' && p.reason._tag === 'NoSlot'
      ? [{ id, evening: p.reason.evening }]
      : []
  )
  const windows = windowPressure(input, base, (kind) =>
    noSlotReasons.some((n) => n.evening === (kind === 'evening'))
  )

  const scenarioPlan = input.actions.some(
    (a) => a.estimatedMinutes._tag === 'Missing'
  )
    ? plan({ ...input, defaultMinutes: SCENARIO_MINUTES })
    : base
  const missed = new Set(misses.map((m) => m.id))
  const scenario = {
    defaultMinutes: SCENARIO_MINUTES,
    unestimated: [...base].filter(
      ([id, p]) =>
        p._tag === 'Scheduled' &&
        actions.get(id)?.estimatedMinutes._tag === 'Missing'
    ).length,
    misses: findMisses(input.actions, scenarioPlan, now, lastDay).filter(
      (m) => !missed.has(m.id)
    ),
    pushedOut: pushedOut(base, scenarioPlan),
  }

  const overdue = input.actions.flatMap((a) => {
    const due = Option.getOrUndefined(a.effectiveDueDate)
    const placement = base.get(a.id)
    return due !== undefined && placement !== undefined && ms(due) < now
      ? [{ id: a.id, due, placement }]
      : []
  })

  const noSlot = noSlotReasons.map((n) => n.id)
  return {
    signal: signalOf(misses, windows, noSlot, scenario),
    misses,
    overdue,
    noSlot,
    windows,
    scenario,
  }
}
