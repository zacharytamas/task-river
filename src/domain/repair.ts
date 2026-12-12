import { DateTime, Option } from 'effect'

import type { Action, ActionId } from '#domain/task.ts'

type Bookings = ReadonlyMap<
  ActionId,
  { readonly start: number; readonly end: number }
>
type Finishes = ReadonlyMap<ActionId, number>

// Cap extra placement passes independently of backlog size, even for impossible deadlines.
const MAX_TRIALS = 12

const upcoming = (pending: readonly Action[], now: number, horizon: number) => {
  const deadlines = new Map<ActionId, number>()
  for (const task of pending) {
    if (Option.isSome(task.effectiveDueDate)) {
      const due = DateTime.toEpochMillis(task.effectiveDueDate.value)
      if (due >= now && due < horizon) {
        deadlines.set(task.id, due)
      }
    }
  }
  return deadlines
}

const score = (
  deadlines: ReadonlyMap<ActionId, number>,
  saved: Bookings,
  finish: Finishes
) => {
  const missed: ActionId[] = []
  let unknown = 0
  let late = 0
  for (const [id, due] of deadlines) {
    const end = finish.get(id)
    if (end === undefined) {
      missed.push(id)
      unknown += 1
    } else if (end > due) {
      missed.push(id)
      late += end - due
    }
  }
  let moved = 0
  for (const [id, block] of saved) {
    if (finish.get(id) !== block.end) {
      moved += 1
    }
  }
  return { missed, unknown, late, moved }
}

type Score = ReturnType<typeof score>

// Never pay for stability with a deadline. Exact ties keep the original plan.
const compare = (a: Score, b: Score) =>
  a.missed.length - b.missed.length ||
  a.unknown - b.unknown ||
  a.late - b.late ||
  a.moved - b.moved

const prioritize = (ordered: readonly Action[], target: ActionId) => {
  const byId = new Map(ordered.map((task) => [task.id, task]))
  const chain = new Set([target])
  for (const id of chain) {
    for (const predecessor of byId.get(id)?.predecessorIds ?? []) {
      chain.add(predecessor)
    }
  }
  return ordered.toSorted(
    (a, b) => Number(chain.has(b.id)) - Number(chain.has(a.id))
  )
}

interface RepairInput<S> {
  readonly initial: S
  readonly pending: readonly Action[]
  readonly now: number
  readonly horizon: number
  readonly saved: Bookings
  readonly deadline: (task: Action) => number
  readonly place: (ordered: readonly Action[], saved: Bookings) => S
}

/** Compare whole plans, counting actual deadlines once, including those on action groups. */
export const repair = <S extends { readonly finish: Finishes }>({
  initial,
  pending,
  now,
  horizon,
  saved,
  deadline,
  place,
}: RepairInput<S>): S => {
  const deadlines = upcoming(pending, now, horizon)
  let best = initial
  let quality = score(deadlines, saved, initial.finish)
  if (quality.missed.length === 0) {
    return best
  }

  // Overdue work and its prerequisites retain first choice of time in every trial.
  const overdue = pending.filter((task) => deadline(task) < now)
  const rest = pending.slice(overdue.length)
  let trials = 0
  const attempt = (order: readonly Action[], reservations: Bookings) => {
    const candidate = place(order, reservations)
    trials += 1
    const next = score(deadlines, saved, candidate.finish)
    if (compare(next, quality) < 0) {
      best = candidate
      quality = next
    }
  }

  // Replay the last order too. A late reservation may have protected a tighter deadline.
  if (quality.moved > 0) {
    const start = (task: Action) => saved.get(task.id)?.start ?? Infinity
    attempt(
      [...overdue, ...rest.toSorted((a, b) => start(a) - start(b))],
      saved
    )
  }
  const targets = quality.missed
  if (targets.length === 0) {
    return best
  }
  const kept = new Map(
    [...saved].filter(([id, block]) => best.finish.get(id) === block.end)
  )
  let lastFinish = now
  for (const id of targets) {
    lastFinish = Math.max(lastFinish, best.finish.get(id) ?? horizon)
  }
  const relevant = [...kept].filter(([, block]) => block.start < lastFinish)
  const later = new Map(
    [...kept].filter(([, block]) => block.start >= lastFinish)
  )
  if (relevant.length > 0) {
    attempt(pending, later)
  }
  for (const target of targets) {
    if (
      trials >= MAX_TRIALS ||
      (quality.missed.length === 0 && quality.moved === 0)
    ) {
      break
    }
    const order = [...overdue, ...prioritize(rest, target)]
    attempt(order, kept)
    if (
      trials < MAX_TRIALS &&
      relevant.length > 0 &&
      quality.missed.includes(target)
    ) {
      attempt(order, later)
    }
  }
  // A broad release can move unrelated tasks. Try to get the same result with one change.
  for (const [id] of relevant) {
    if (
      trials >= MAX_TRIALS ||
      (quality.missed.length === 0 && quality.moved <= 1)
    ) {
      break
    }
    const retained = new Map(kept)
    retained.delete(id)
    attempt(pending, retained)
  }
  return best
}
