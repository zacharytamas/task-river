import { DateTime, Option, Schema } from 'effect'

import { ActionId } from '#domain/omnifocus.ts'
import type { Action } from '#domain/omnifocus.ts'
import { addDays, Interval, localDate, window } from '#domain/time.ts'
import type { LocalDate } from '#domain/time.ts'

/** Keep eligible blocks in place for today and tomorrow. */
export const STABILITY_DAYS = 2
/** Look further ahead to spot missed deadlines. */
export const PLANNING_DAYS = 7
/** Minutes for an action OmniFocus has no estimate for. */
export const DEFAULT_MINUTES = 5

/** Where any block may go on `day`. */
export const dayWindow = (day: LocalDate) => window(day, '06:00', '23:00')
/** Where an evening-only block may go on `day`. */
export const eveningWindow = (day: LocalDate) => window(day, '18:00', '23:00')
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
  NoSlot: { evening: Schema.Boolean },
})
export type Reason = typeof Reason.Type

export const Placement = Schema.TaggedUnion({
  /** The block in progress. Never moved, even when it now breaks a rule. */
  Active: { block: Interval, conflicts: Schema.Array(Conflict) },
  /** Keep this block in the next plan if it still fits. */
  Scheduled: { block: Interval },
  /** Recompute this block on the next run. */
  Later: { block: Interval },
  /** Deferred past the planning window, directly or through a predecessor. */
  Waiting: { until: Schema.DateTimeUtc },
  Unplaceable: { reason: Reason },
  /** Action groups only order their children. */
  Group: {},
})
export type Placement = typeof Placement.Type

export interface PlanInput {
  readonly now: DateTime.Utc
  readonly actions: readonly Action[]
  readonly evening: ReadonlySet<ActionId>
  /** Commitments the plan must not overlap. */
  readonly busy: readonly Interval[]
  /** Blocks carried forward from the previous plan, by action. */
  readonly savedBlocks: ReadonlyMap<ActionId, Interval>
  /** Minutes for an action with no estimate. */
  readonly defaultMinutes: number
}

interface Span {
  readonly start: number
  readonly end: number
}

const MINUTE = 60_000
/** New blocks start on a five-minute mark. */
const STEP = 5 * MINUTE
const onStep = (t: number) => Math.ceil(t / STEP) * STEP
const ms = DateTime.toEpochMillis
const span = (i: Interval): Span => ({ start: ms(i.start), end: ms(i.end) })
const interval = (s: Span): Interval => ({
  start: DateTime.makeUnsafe(s.start),
  end: DateTime.makeUnsafe(s.end),
})
const overlaps = (a: Span, b: Span) => a.start < b.end && b.start < a.end
const within = (s: Span, w: Span) => w.start <= s.start && s.end <= w.end

/** The first `length`-long gap starting on a step at or after `floor` inside one of `windows`. */
const earliest = (
  floor: number,
  length: number,
  windows: Span[],
  occupied: Span[]
): Span | undefined => {
  const sorted = occupied.toSorted((a, b) => a.start - b.start)
  const fit = (w: Span): Span | undefined => {
    let start = onStep(Math.max(w.start, floor))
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
  return windows.map(fit).find((s) => s !== undefined)
}

const holdReason = (a: Action): Reason | undefined => {
  if (a.kind === 'action' && a.estimatedMinutes._tag === 'Unreadable') {
    return { _tag: 'UnreadableEstimate' }
  }
  const { blocked, reasons } = a.availability
  if (!blocked) {
    return undefined
  }
  if (reasons.includes('onHold')) {
    return { _tag: 'OnHold' }
  }
  const explained =
    reasons.length > 0 &&
    reasons.every((r) => r === 'deferred' || r === 'predecessor')
  return explained ? undefined : { _tag: 'BlockedUnexplained' }
}

/** What every step reads and none changes. */
interface Planner {
  readonly input: PlanInput
  readonly rawNow: number
  readonly now: number
  readonly stabilityEnd: number
  readonly planningEnd: number
  readonly predecessors: (a: Action) => ActionId[]
  readonly windowsFor: (a: Action) => Span[]
  readonly length: (a: Action) => number
  readonly deadline: (a: Action) => number
}

/** What the steps build up. */
interface State {
  readonly result: Map<ActionId, Placement>
  /** When each placed action's work ends, for the work that waits on it. */
  readonly finish: Map<ActionId, number>
  readonly occupied: Span[]
  /** Future blocks that could still stand. Others avoid them unless a deadline needs the time. */
  readonly held: Map<ActionId, Span>
}

/**
 * Each action's deadline is its own due date or the latest finish that lets
 * its dependents meet theirs.
 */
const deadlines = (
  actions: readonly Action[],
  predecessors: (a: Action) => ActionId[],
  length: (a: Action) => number
) => {
  const successors = new Map<ActionId, Action[]>()
  for (const a of actions) {
    for (const p of predecessors(a)) {
      successors.set(p, [...(successors.get(p) ?? []), a])
    }
  }
  const known = new Map<ActionId, number>()
  const deadline = (a: Action, visiting = new Set<ActionId>()): number => {
    const cached = known.get(a.id)
    if (cached !== undefined) {
      return cached
    }
    if (visiting.has(a.id)) {
      return Infinity
    }
    visiting.add(a.id)
    let d = Option.match(a.effectiveDueDate, {
      onNone: () => Infinity,
      onSome: ms,
    })
    for (const s of successors.get(a.id) ?? []) {
      d = Math.min(d, deadline(s, visiting) - length(s))
    }
    visiting.delete(a.id)
    known.set(a.id, d)
    return d
  }
  return (a: Action) => deadline(a)
}

const makePlanner = (input: PlanInput): Planner => {
  const rawNow = ms(input.now)
  const today = localDate(input.now)
  const days = planningDays(input.now)
  const dayWindows = days.map((d) => span(dayWindow(d)))
  const eveningWindows = days.map((d) => span(eveningWindow(d)))
  const ids = new Set(input.actions.map((a) => a.id))
  // The snapshot holds only remaining actions, so an absent predecessor is finished.
  const predecessors = (a: Action) =>
    a.predecessorIds.filter((id) => ids.has(id))
  const length = (a: Action) => {
    if (a.kind === 'actionGroup') {
      return 0
    }
    const { estimatedMinutes: e } = a
    return (e._tag === 'Explicit' ? e.minutes : input.defaultMinutes) * MINUTE
  }
  return {
    input,
    rawNow,
    now: Math.ceil(rawNow / MINUTE) * MINUTE,
    stabilityEnd: span(dayWindow(addDays(today, STABILITY_DAYS))).start,
    planningEnd: span(dayWindow(addDays(today, PLANNING_DAYS - 1))).end,
    predecessors,
    windowsFor: (a) => (input.evening.has(a.id) ? eveningWindows : dayWindows),
    length,
    deadline: deadlines(input.actions, predecessors, length),
  }
}

const activeConflicts = (p: Planner, a: Action, b: Span) => {
  const checks: [Conflict, boolean][] = [
    ['overlapsCommitment', p.input.busy.some((i) => overlaps(span(i), b))],
    ['estimateChanged', b.end - b.start !== p.length(a)],
    ['outsideWindow', !p.windowsFor(a).some((w) => within(b, w))],
    [
      'beforeDefer',
      Option.exists(a.effectiveDeferDate, (t) => ms(t) > b.start),
    ],
    ['predecessorOpen', p.predecessors(a).length > 0],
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

const holdSavedBlocks = (p: Planner, s: State) => {
  const byId = new Map(p.input.actions.map((a) => [a.id, a]))
  for (const [id, block] of p.input.savedBlocks) {
    const a = byId.get(id)
    const b = span(block)
    const sameLength = a !== undefined && b.end - b.start === p.length(a)
    if (sameLength && !s.result.has(id) && b.start >= p.now) {
      s.held.set(id, b)
    }
  }
}

/** Earliest deadline first, then evening-only work, then OmniFocus order. */
const byUrgency = (p: Planner) => {
  const order = new Map(p.input.actions.map((a, i) => [a.id, i]))
  const evening = (a: Action) => Number(p.input.evening.has(a.id))
  return (a: Action, b: Action) =>
    p.deadline(a) - p.deadline(b) ||
    evening(b) - evening(a) ||
    (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0)
}

const chooseSlot = (
  p: Planner,
  s: State,
  a: Action,
  floor: number
): Span | undefined => {
  const due = p.deadline(a)
  const windows = p.windowsFor(a)
  const others = [...s.held].filter(([id]) => id !== a.id).map(([, b]) => b)
  const polite = earliest(floor, p.length(a), windows, [
    ...s.occupied,
    ...others,
  ])
  const pushy = earliest(floor, p.length(a), windows, s.occupied)
  if (due < p.now) {
    // Overdue: the earliest legal time, moving flexible work aside.
    return pushy
  }
  const onTime = (b: Span | undefined) => b !== undefined && b.end <= due
  const own = s.held.get(a.id)
  const ownStands =
    own !== undefined &&
    own.start >= floor &&
    windows.some((w) => within(own, w)) &&
    !s.occupied.some((o) => overlaps(o, own))
  if (ownStands && (onTime(own) || !onTime(pushy))) {
    return own
  }
  if (onTime(polite)) {
    return polite
  }
  const pushyIsEarlier =
    pushy !== undefined && (!polite || pushy.end < polite.end)
  return pushyIsEarlier ? pushy : polite
}

const placementFor = (p: Planner, s: State, a: Action): Placement => {
  const blocker = p.predecessors(a).find((id) => !s.finish.has(id))
  if (blocker) {
    const waiting = s.result.get(blocker)
    return waiting?._tag === 'Waiting'
      ? waiting
      : { _tag: 'Unplaceable', reason: { _tag: 'WaitsOn', id: blocker } }
  }
  const defer = Option.match(a.effectiveDeferDate, {
    onNone: () => p.now,
    onSome: ms,
  })
  const floor = Math.max(
    p.now,
    defer,
    ...p.predecessors(a).map((id) => s.finish.get(id) ?? p.now)
  )
  if (a.kind === 'actionGroup') {
    s.finish.set(a.id, floor)
    return { _tag: 'Group' }
  }
  if (defer >= p.planningEnd) {
    return { _tag: 'Waiting', until: DateTime.makeUnsafe(defer) }
  }
  const chosen = chooseSlot(p, s, a, floor)
  if (!chosen) {
    const evening = p.input.evening.has(a.id)
    return { _tag: 'Unplaceable', reason: { _tag: 'NoSlot', evening } }
  }
  s.occupied.push(chosen)
  s.finish.set(a.id, chosen.end)
  const tag = chosen.start < p.stabilityEnd ? 'Scheduled' : 'Later'
  return { _tag: tag, block: interval(chosen) }
}

export const plan = (input: PlanInput): Map<ActionId, Placement> => {
  const p = makePlanner(input)
  const s: State = {
    result: new Map(),
    finish: new Map(),
    occupied: input.busy.map(span),
    held: new Map(),
  }
  markActive(p, s)
  markHolds(p, s)
  holdSavedBlocks(p, s)
  const pending = input.actions
    .filter((a) => !s.result.has(a.id))
    .toSorted(byUrgency(p))
  for (;;) {
    const next = pending.findIndex((a) =>
      p.predecessors(a).every((id) => s.result.has(id))
    )
    const [a] = next === -1 ? [] : pending.splice(next, 1)
    if (!a) {
      break
    }
    s.result.set(a.id, placementFor(p, s, a))
    s.held.delete(a.id)
  }
  for (const a of pending) {
    s.result.set(a.id, { _tag: 'Unplaceable', reason: { _tag: 'Cycle' } })
  }
  return s.result
}
