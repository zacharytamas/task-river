import { DateTime, Option, Schema } from 'effect'

import { cycleIds } from '#domain/cycles.ts'
import { repair } from '#domain/repair.ts'
import { availability, planningHours, scheduleKey } from '#domain/schedule.ts'
import type { ScheduleCatalog } from '#domain/schedule.ts'
import { ActionId } from '#domain/task.ts'
import type { Action } from '#domain/task.ts'
import { addDays, Interval, localDate, midnight, window } from '#domain/time.ts'
import type { LocalDate } from '#domain/time.ts'

/** Keep eligible blocks in place for today and tomorrow. */
export const STABILITY_DAYS = 2
/** Look further ahead to spot missed deadlines. */
export const PLANNING_DAYS = 7
/** Minutes for an action without an estimate. */
export const DEFAULT_MINUTES = 5

/** Where any block may go on `day`. */
export const dayWindow = (day: LocalDate) => window(day, ...planningHours)
/** The local days the plan covers, starting today. */
export const planningDays = (now: DateTime.Utc) => {
  const today = localDate(now)
  return Array.from({ length: PLANNING_DAYS }, (_, i) => addDays(today, i))
}

export const Conflict = Schema.Literals([
  'overlapsCommitment',
  'estimateChanged',
  'outsideWindow',
  'beforeDefer',
  'predecessorOpen',
])
export type Conflict = typeof Conflict.Type

/** Why an action has no place in the plan. */
export const Reason = Schema.TaggedUnion({
  OnHold: {},
  BlockedUnexplained: {},
  UnreadableEstimate: {},
  Cycle: {},
  WaitsOn: { id: ActionId },
  NoSlot: { schedules: Schema.Array(Schema.String) },
  ScheduleConflict: { schedules: Schema.Array(Schema.String) },
})
export type Reason = typeof Reason.Type

export const Placement = Schema.TaggedUnion({
  /** The block in progress. Never moved, even when it now breaks a rule. */
  Active: {
    block: Interval,
    conflicts: Schema.Array(Conflict),
    startedNow: Schema.optionalKey(Schema.Literal(true)),
  },
  /** Keep this block in the next plan if it still fits. */
  Scheduled: { block: Interval },
  /** Recompute this block on the next run. */
  Later: { block: Interval },
  /** Deferred past the planning window, directly or through a predecessor. */
  Waiting: { until: Schema.DateTimeUtc },
  Unplaceable: { reason: Reason },
  /** Action groups only order their children. */
  Group: { finish: Schema.DateTimeUtc },
})
export type Placement = typeof Placement.Type

export interface PlanInput {
  readonly now: DateTime.Utc
  readonly actions: readonly Action[]
  readonly schedules: ScheduleCatalog
  /** Commitments the plan must not overlap. */
  readonly busy: readonly Interval[]
  /** Blocks carried forward from the previous plan, by action. */
  readonly savedBlocks: ReadonlyMap<ActionId, Interval>
  /** Time freed by ending the current block early. */
  readonly releasedUntil?: DateTime.Utc
  /** Minutes for an action with no estimate. */
  readonly defaultMinutes: number
}

interface Span {
  readonly start: number
  readonly end: number
}

const MINUTE = 60_000
/** Use five-minute marks except when starting immediately after a completion. */
const STEP = 5 * MINUTE
export const onStep = (t: number) => Math.ceil(t / STEP) * STEP
const ms = DateTime.toEpochMillis
const span = (i: Interval): Span => ({ start: ms(i.start), end: ms(i.end) })
const interval = (s: Span): Interval => ({
  start: DateTime.makeUnsafe(s.start),
  end: DateTime.makeUnsafe(s.end),
})
const overlaps = (a: Span, b: Span) => a.start < b.end && b.start < a.end
const within = (s: Span, w: Span) => w.start <= s.start && s.end <= w.end

/** The first uninterrupted gap at or after the requested start. */
const earliest = (
  floor: number,
  length: number,
  windows: Span[],
  occupied: Span[],
  immediateStart?: number
): Span | undefined => {
  const sorted = occupied.toSorted((a, b) => a.start - b.start)
  const fit = (w: Span): Span | undefined => {
    let start =
      floor === immediateStart && floor >= w.start
        ? floor
        : onStep(Math.max(w.start, floor))
    for (const o of sorted) {
      if (start + length <= o.start) {
        break
      }
      if (o.end > start) {
        start = onStep(o.end)
      }
    }
    return start + length <= w.end ? { start, end: start + length } : undefined
  }
  for (const w of windows) {
    const block = fit(w)
    if (block) {
      return block
    }
  }
  return undefined
}

const holdReason = (a: Action): Reason | undefined => {
  if (a.kind === 'action' && a.estimatedMinutes._tag === 'Unreadable') {
    return { _tag: 'UnreadableEstimate' }
  }
  return a.hold === null ? undefined : { _tag: a.hold }
}

/** What every step reads and none changes. */
interface Planner {
  readonly input: PlanInput
  readonly immediateStart: number | undefined
  readonly reservations: ReadonlyMap<ActionId, Interval>
  readonly previousStart: (a: Action) => number
  readonly rawNow: number
  readonly now: number
  readonly stabilityEnd: number
  readonly planningEnd: number
  readonly scheduleFor: (a: Action) => {
    windows: Span[]
    names: string[]
    minutes: number
  }
  readonly length: (a: Action) => number
}

/** What the steps build up. */
interface State {
  readonly result: Map<ActionId, Placement>
  /** When each placed action's work ends, for the work that waits on it. */
  readonly finish: Map<ActionId, number>
  readonly occupied: Span[]
}

/**
 * Each action's deadline is its own due date or the latest finish that lets
 * its dependents meet theirs.
 */
const deadlines = (
  actions: readonly Action[],
  length: (a: Action) => number
) => {
  const successors = new Map<ActionId, Action[]>()
  for (const a of actions) {
    for (const p of a.predecessorIds) {
      successors.set(p, [...(successors.get(p) ?? []), a])
    }
  }
  const known = new Map<ActionId, number>()
  const deadline = (a: Action): number => {
    const cached = known.get(a.id)
    if (cached !== undefined) {
      return cached
    }
    let d = Option.match(a.effectiveDueDate, {
      onNone: () => Infinity,
      onSome: ms,
    })
    for (const s of successors.get(a.id) ?? []) {
      d = Math.min(d, deadline(s) - length(s))
    }
    known.set(a.id, d)
    return d
  }
  return deadline
}

const refreshPolicy = (input: PlanInput, rawNow: number) => {
  if (input.releasedUntil && rawNow < ms(input.releasedUntil)) {
    return {
      now: rawNow,
      immediateStart: rawNow,
      reservations: new Map<ActionId, Interval>(),
      previousStart: (a: Action) => {
        const prior = input.savedBlocks.get(a.id)
        return prior ? ms(prior.start) : Infinity
      },
    }
  }
  return {
    now: Math.ceil(rawNow / MINUTE) * MINUTE,
    immediateStart: undefined,
    reservations: input.savedBlocks,
    previousStart: () => Infinity,
  }
}

const makePlanner = (input: PlanInput): Planner => {
  const rawNow = ms(input.now)
  const today = localDate(input.now)
  const days = planningDays(input.now)
  const cache = new Map<string, ReturnType<Planner['scheduleFor']>>()
  const keys = new Map(
    input.actions.map((a) => [a.id, scheduleKey(a.scheduleIds)])
  )
  const scheduleFor = (a: Action) => {
    const key = keys.get(a.id) ?? scheduleKey(a.scheduleIds)
    const existing = cache.get(key)
    if (existing) {
      return existing
    }
    const allowed = availability(input.schedules, a.scheduleIds)
    const windows = days.flatMap(allowed.on).map(span)
    const minutes = windows.reduce(
      (total, w) => total + (w.end - w.start) / MINUTE,
      0
    )
    const result = { windows, names: allowed.names, minutes }
    cache.set(key, result)
    return result
  }
  const length = (a: Action) => {
    const { estimatedMinutes: e } = a
    // These pass on their deadline without reserving time of their own.
    if (a.kind === 'actionGroup' || e._tag === 'Unreadable') {
      return 0
    }
    return (e._tag === 'Explicit' ? e.minutes : input.defaultMinutes) * MINUTE
  }
  return {
    input,
    rawNow,
    ...refreshPolicy(input, rawNow),
    stabilityEnd: span(dayWindow(addDays(today, STABILITY_DAYS))).start,
    planningEnd: span(dayWindow(addDays(today, PLANNING_DAYS - 1))).end,
    scheduleFor,
    length,
  }
}

const activeConflicts = (p: Planner, a: Action, b: Span) => {
  const checks: [Conflict, boolean][] = [
    ['overlapsCommitment', p.input.busy.some((i) => overlaps(span(i), b))],
    ['estimateChanged', b.end - b.start !== p.length(a)],
    ['outsideWindow', !p.scheduleFor(a).windows.some((w) => within(b, w))],
    [
      'beforeDefer',
      Option.exists(a.effectiveDeferDate, (t) => ms(t) > b.start),
    ],
    ['predecessorOpen', a.predecessorIds.length > 0],
  ]
  return checks.filter(([, broken]) => broken).map(([c]) => c)
}

/** The block in progress stays exactly where it is. */
const markActive = (p: Planner, s: State) => {
  for (const a of p.input.actions) {
    const block = p.input.savedBlocks.get(a.id)
    if (!block || a.kind === 'actionGroup') {
      continue
    }
    const b = span(block)
    if (b.start <= p.rawNow && p.rawNow < b.end) {
      const conflicts = activeConflicts(p, a, b)
      s.result.set(a.id, { _tag: 'Active', block, conflicts })
      s.finish.set(a.id, b.end)
      s.occupied.push(b)
    }
  }
}

const markHolds = (p: Planner, s: State) => {
  for (const a of p.input.actions) {
    const reason = s.result.has(a.id) ? undefined : holdReason(a)
    if (reason) {
      s.result.set(a.id, { _tag: 'Unplaceable', reason })
    }
  }
}

const release = (p: Planner, a: Action) =>
  ms(Option.getOrElse(a.effectiveDeferDate, () => p.input.now))

const eligibleBlocks = (p: Planner, s: State, pending: readonly Action[]) => {
  const blocks = new Map<ActionId, Span>()
  for (const a of pending) {
    const saved = p.reservations.get(a.id)
    if (!saved || a.kind === 'actionGroup') {
      continue
    }
    const b = span(saved)
    if (
      !a.predecessorIds.some((id) => s.result.has(id) && !s.finish.has(id)) &&
      b.start < p.stabilityEnd &&
      b.end - b.start === p.length(a) &&
      b.start >= Math.max(p.now, release(p, a)) &&
      p.scheduleFor(a).windows.some((w) => within(b, w)) &&
      !s.occupied.some((o) => overlaps(o, b))
    ) {
      blocks.set(a.id, b)
    }
  }
  return blocks
}

type Prioritized = Planner & {
  readonly deadline: (a: Action) => number
  readonly saved: ReadonlyMap<ActionId, Span>
  readonly held: ReadonlyMap<ActionId, Span>
}

/** After an early finish, previous start times break urgency ties without reserving time. */
const byUrgency = (p: Prioritized) => {
  const order = new Map(p.input.actions.map((a, i) => [a.id, i]))
  return (a: Action, b: Action) =>
    p.deadline(a) - p.deadline(b) ||
    p.scheduleFor(a).minutes - p.scheduleFor(b).minutes ||
    p.previousStart(a) - p.previousStart(b) ||
    (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0)
}

const chooseSlot = (
  p: Prioritized,
  s: State,
  a: Action,
  floor: number
): Span | undefined => {
  const due = p.deadline(a)
  const { windows } = p.scheduleFor(a)
  if (p.saved.size === 0 || due < p.now) {
    // Only the opening at this instant can bypass the five-minute grid.
    return earliest(floor, p.length(a), windows, s.occupied, p.immediateStart)
  }
  const own = p.saved.get(a.id)
  if (
    own !== undefined &&
    own.end <= due &&
    own.start >= floor &&
    !s.occupied.some((o) => overlaps(o, own))
  ) {
    return own
  }
  const others = [...p.held]
    .filter(([id]) => id !== a.id && !s.result.has(id))
    .map(([, b]) => b)
  const withReservations = earliest(floor, p.length(a), windows, [
    ...s.occupied,
    ...others,
  ])
  if (due === Infinity || (withReservations && withReservations.end <= due)) {
    return withReservations
  }
  return earliest(floor, p.length(a), windows, s.occupied)
}

const placementFor = (p: Prioritized, s: State, a: Action): Placement => {
  let defer = release(p, a)
  let floor = p.now
  for (const id of a.predecessorIds) {
    const predecessor = s.result.get(id)
    if (predecessor?._tag === 'Unplaceable') {
      return { _tag: 'Unplaceable', reason: { _tag: 'WaitsOn', id } }
    }
    if (predecessor?._tag === 'Waiting') {
      defer = Math.max(defer, ms(predecessor.until))
    }
    floor = Math.max(floor, s.finish.get(id) ?? p.now)
  }
  if (defer >= p.planningEnd) {
    return { _tag: 'Waiting', until: DateTime.makeUnsafe(defer) }
  }
  floor = Math.max(floor, defer)
  if (a.kind === 'actionGroup') {
    s.finish.set(a.id, floor)
    return { _tag: 'Group', finish: DateTime.makeUnsafe(floor) }
  }
  const chosen = chooseSlot(p, s, a, floor)
  if (!chosen) {
    const { windows, names } = p.scheduleFor(a)
    const reason: Reason =
      windows.length === 0
        ? { _tag: 'ScheduleConflict', schedules: names }
        : { _tag: 'NoSlot', schedules: names }
    return { _tag: 'Unplaceable', reason }
  }
  s.occupied.push(chosen)
  s.finish.set(a.id, chosen.end)
  if (chosen.start === p.immediateStart) {
    return {
      _tag: 'Active',
      block: interval(chosen),
      conflicts: [],
      startedNow: true,
    }
  }
  const tag = chosen.start < p.stabilityEnd ? 'Scheduled' : 'Later'
  return { _tag: tag, block: interval(chosen) }
}

const place = (p: Prioritized, fixed: State, ordered: readonly Action[]) => {
  const s: State = {
    result: new Map(fixed.result),
    finish: new Map(fixed.finish),
    occupied: [...fixed.occupied],
  }
  const pending = [...ordered]
  while (pending.length > 0) {
    const next = pending.findIndex((a) =>
      a.predecessorIds.every((id) => s.result.has(id))
    )
    const [a] = next === -1 ? [] : pending.splice(next, 1)
    if (!a) {
      throw new Error('Unresolved cycle in the planning graph')
    }
    s.result.set(a.id, placementFor(p, s, a))
  }
  return s
}

const placeWithReservations = (
  p: Prioritized,
  fixed: State,
  pending: readonly Action[]
) => {
  const kept = (blocks: ReadonlyMap<ActionId, Span>, state: State) =>
    new Map(
      [...blocks].filter(([id, block]) => state.finish.get(id) === block.end)
    )

  let held = p.saved
  let current = place(p, fixed, pending)
  // Each retry releases at least one failed reservation.
  for (;;) {
    const remaining = kept(held, current)
    if (remaining.size === held.size) {
      break
    }
    held = remaining
    current = place({ ...p, held }, fixed, pending)
  }
  if (p.saved.size - held.size < 2) {
    return current
  }

  // Try prerequisites first. Each successful pass keeps more bookings and can unlock others.
  const candidates = [...p.saved].toSorted(([, a], [, b]) => a.start - b.start)
  let protectedBlocks = kept(p.saved, current)
  for (;;) {
    const before = protectedBlocks.size
    for (const [id, block] of candidates) {
      if (protectedBlocks.has(id)) {
        continue
      }
      const trialHolds = new Map(protectedBlocks).set(id, block)
      const trial = place({ ...p, held: trialHolds }, fixed, pending)
      if (kept(trialHolds, trial).size === trialHolds.size) {
        current = trial
        protectedBlocks = kept(p.saved, current)
      }
    }
    if (protectedBlocks.size === before) {
      return current
    }
  }
}

export const plan = (input: PlanInput): Map<ActionId, Placement> => {
  const p = makePlanner(input)
  const fixed: State = {
    result: new Map(),
    finish: new Map(),
    occupied: input.busy.map(span),
  }
  markActive(p, fixed)
  markHolds(p, fixed)
  const remaining = input.actions.filter((a) => !fixed.result.has(a.id))
  const cyclic = new Set(cycleIds(input.actions))
  // Active and held actions can break a cycle for placement.
  const cycles = [...cyclic].some((id) => fixed.result.has(id))
    ? cycleIds(remaining)
    : cyclic
  for (const id of cycles) {
    fixed.result.set(id, { _tag: 'Unplaceable', reason: { _tag: 'Cycle' } })
  }
  const pending = remaining.filter((a) => !fixed.result.has(a.id))
  const saved = eligibleBlocks(p, fixed, pending)
  const prioritized = {
    ...p,
    deadline: deadlines(
      input.actions.filter((a) => !cyclic.has(a.id)),
      p.length
    ),
    saved,
    held: saved,
  }
  pending.sort(byUrgency(prioritized))
  const initial = placeWithReservations(prioritized, fixed, pending)
  return repair({
    initial,
    pending,
    now: p.rawNow,
    horizon: ms(midnight(addDays(localDate(input.now), PLANNING_DAYS))),
    saved,
    deadline: prioritized.deadline,
    place: (ordered, reservations) =>
      place(
        { ...prioritized, saved: reservations, held: reservations },
        fixed,
        ordered
      ),
  }).result
}
