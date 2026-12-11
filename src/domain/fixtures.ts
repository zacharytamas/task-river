/** Builders shared by the domain tests. */
import { DateTime, Option } from 'effect'

import { ActionId } from '#domain/omnifocus.ts'
import type { Action } from '#domain/omnifocus.ts'
import { DEFAULT_MINUTES } from '#domain/plan.ts'
import type { Placement, PlanInput } from '#domain/plan.ts'
import { wallClock, zone } from '#domain/time.ts'
import type { Interval } from '#domain/time.ts'

/** A New York wall-clock time, e.g. `at('2026-12-14T08:00')`. */
export const at = (wall: string) =>
  Option.getOrThrow(wallClock(wall.length === 16 ? `${wall}:00` : wall))

export const span = (from: string, to: string): Interval => ({
  start: at(from),
  end: at(to),
})

export const id = (s: string) => ActionId.make(s)

export const MONDAY_8AM = at('2026-12-14T08:00')

export const action = (
  name: string,
  fields: Partial<Omit<Action, 'id' | 'name'>> & { minutes?: number } = {}
): Action => {
  const { minutes, ...rest } = fields
  return {
    id: id(name),
    name,
    kind: 'action',
    estimatedMinutes:
      minutes === undefined
        ? { _tag: 'Missing' }
        : { _tag: 'Explicit', minutes },
    effectiveDeferDate: Option.none(),
    effectiveDueDate: Option.none(),
    predecessorIds: [],
    availability: { blocked: false, reasons: [] },
    ...rest,
  }
}

/** A plan input with an empty calendar and the five-minute default. */
export const planInput = (
  input: Partial<PlanInput> & Pick<PlanInput, 'now' | 'actions'>
): PlanInput => ({
  evening: new Set(),
  busy: [],
  savedBlocks: new Map(),
  defaultMinutes: DEFAULT_MINUTES,
  ...input,
})

const local = (t: DateTime.Utc) =>
  DateTime.formatIsoZoned(DateTime.setZone(t, zone)).slice(0, 16)

/** A placement with its block as local wall-clock strings, for readable assertions. */
export const show = (p: Placement | undefined) => {
  if (p === undefined || !('block' in p)) {
    return p
  }
  return {
    ...p,
    block: `${local(p.block.start)}–${local(p.block.end).slice(11)}`,
  }
}
