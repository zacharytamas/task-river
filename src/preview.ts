import type { Interval } from './time.ts'

export const DEFAULT_MINUTES = 5

export interface Task {
  id: string
  title: string
  minutes?: number | null
  defer?: number | null
  due?: number | null
  after: string[]
  slots?: Interval[]
}
export interface Block {
  id: string
  title: string
  start: number
  end: number
}
export type Owned = Block & { eventId: string }
export interface Snapshot {
  now: number
  windows: Interval[]
  busy: Interval[]
  tasks: Task[]
  completed: string[]
  owned: Owned[]
  complete: boolean
  policy?: 'direct' | 'chain'
}
export type Change =
  | { kind: 'create'; id: string; eventId?: undefined; block: Block }
  | { kind: 'update'; id: string; eventId: string; block: Block }
  | { kind: 'remove'; id: string; eventId: string; block?: undefined }
const duration = (t: Task) => t.minutes ?? DEFAULT_MINUTES
const lateAt = (t: Task, end: number) =>
  t.due !== null && t.due !== undefined && end > t.due
const rankOf = (rank: Map<string, number>, id: string) => {
  const r = rank.get(id)
  if (r === undefined) {
    throw new Error(`Task ${id} has no rank`)
  }
  return r
}
// Validate the snapshot and index it. Throws before any placement work.
const index = (s: Snapshot) => {
  if (!s.complete) {
    throw new Error('Partial snapshot. No change list.')
  }
  const byId = new Map(s.tasks.map((t) => [t.id, t]))
  const done = new Set(s.completed)
  const old = new Map(s.owned.map((e) => [e.id, e]))
  if (
    byId.size !== s.tasks.length ||
    old.size !== s.owned.length ||
    new Set(s.owned.map((e) => e.eventId)).size !== old.size ||
    s.tasks.some((t) => done.has(t.id))
  ) {
    throw new Error('Ambiguous identity')
  }
  const windows = s.windows.toSorted((a, b) => a[0] - b[0])
  if (
    !Number.isFinite(s.now) ||
    [...windows, ...s.busy].some(
      ([a, b]) => !Number.isFinite(a) || !Number.isFinite(b) || a >= b
    ) ||
    windows.some(([a], i) => {
      const prev = windows[i - 1]
      return prev !== undefined && a < prev[1]
    })
  ) {
    throw new Error('Invalid calendar intervals')
  }
  if (
    s.tasks.some(
      (t) =>
        !Number.isFinite(duration(t)) ||
        duration(t) <= 0 ||
        [t.defer, t.due].some(
          (x) => x !== null && x !== undefined && !Number.isFinite(x)
        )
    )
  ) {
    throw new Error('Invalid task dates or estimate')
  }
  return { byId, done, old, windows }
}
// One relaxation pass: pull each prerequisite's rank ahead of its dependents.
const relax = (tasks: Task[], rank: Map<string, number>) => {
  let changed = false
  for (const t of tasks) {
    for (const id of t.after) {
      const priority = rankOf(rank, t.id) - duration(t)
      if (priority < (rank.get(id) ?? -Infinity)) {
        rank.set(id, priority)
        changed = true
      }
    }
  }
  return changed
}
const rankTasks = (s: Snapshot) => {
  const rank = new Map(s.tasks.map((t) => [t.id, t.due ?? Infinity]))
  if (s.policy !== 'direct') {
    // At most one pass per task, stopping early once a pass changes nothing.
    let passes = s.tasks.length
    while (passes > 0 && relax(s.tasks, rank)) {
      passes -= 1
    }
  }
  return rank
}
// Earliest start at or after floor that fits n minutes in an allowed interval. occupied is sorted by start.
const firstFit = (
  allowed: Interval[],
  occupied: Interval[],
  floor: number,
  n: number
) => {
  for (const [left, right] of allowed) {
    let a = Math.max(left, floor)
    for (const [l, r] of occupied) {
      if (a + n <= l) {
        break
      }
      if (r > a) {
        a = r
      }
    }
    if (a + n <= right) {
      return a
    }
  }
}
const diff = (blocks: Block[], old: Map<string, Owned>, done: Set<string>) => {
  const changes: Change[] = []
  for (const b of blocks) {
    const e = old.get(b.id)
    if (!e) {
      changes.push({ kind: 'create', id: b.id, block: b })
    } else if (e.start !== b.start || e.end !== b.end || e.title !== b.title) {
      changes.push({ kind: 'update', id: b.id, eventId: e.eventId, block: b })
    }
  }
  for (const e of old.values()) {
    if (done.has(e.id)) {
      changes.push({ kind: 'remove', id: e.id, eventId: e.eventId })
    }
  }
  return changes
}
/** Preview placements and changes for a complete read-only scheduling snapshot. Times are epoch minutes. */
export default function preview(s: Snapshot) {
  const { byId, done, old, windows } = index(s)
  const placed = new Map<string, Block>()
  const occupied = [...s.busy]
  const issues: { id: string; reason: string }[] = []
  const late: string[] = []
  // No inference of completion from absence. Unresolved identities keep their time.
  for (const e of old.values()) {
    if (!byId.has(e.id) && !done.has(e.id)) {
      occupied.push([e.start, e.end])
      issues.push({ id: e.id, reason: 'unresolved prior event' })
    }
  }
  const allowed = (t: Task): Interval[] => {
    const { slots } = t
    return slots === undefined
      ? windows
      : windows
          .flatMap(([l, r]) =>
            slots
              .map(([a, b]): Interval => [Math.max(a, l), Math.min(b, r)])
              .filter(([a, b]) => a < b)
          )
          .toSorted((a, b) => a[0] - b[0])
  }
  const bounds = (t: Task, a: number, b: number) =>
    allowed(t).some(([l, r]) => a >= l && b <= r)
  const free = (a: number, b: number) =>
    occupied.every(([l, r]) => b <= l || a >= r)
  const reserve = (t: Task, a: number) => {
    const end = a + duration(t)
    placed.set(t.id, { id: t.id, title: t.title, start: a, end })
    occupied.push([a, end])
    if (lateAt(t, end)) {
      late.push(t.id)
    }
  }
  const conflicts = (t: Task, e: Owned) =>
    !bounds(t, e.start, e.end) ||
    !free(e.start, e.end) ||
    e.start < (t.defer ?? -Infinity) ||
    t.after.some((id) => !done.has(id))
  const warnings: string[] = []
  for (const t of s.tasks) {
    const e = old.get(t.id)
    if (!e || !(e.start <= s.now && s.now < e.end)) {
      continue
    }
    if (conflicts(t, e)) {
      warnings.push(`Active event conflicts with current constraints: ${t.id}`)
    }
    placed.set(t.id, { id: e.id, title: e.title, start: e.start, end: e.end })
    occupied.push([e.start, e.end])
    if (lateAt(t, e.end)) {
      late.push(t.id)
    }
  }
  const rank = rankTasks(s)
  // An upcoming event that still fits keeps its slot.
  const keeps = (t: Task, e: Owned | undefined, floor: number): e is Owned =>
    e !== undefined &&
    e.start > s.now &&
    e.start >= floor &&
    e.end - e.start === duration(t) &&
    bounds(t, e.start, e.end) &&
    free(e.start, e.end) &&
    e.end <= rankOf(rank, t.id)
  const candidates = s.tasks
    .filter((t) => !placed.has(t.id))
    .toSorted(
      (a, b) =>
        rankOf(rank, a.id) - rankOf(rank, b.id) ||
        Number(!!b.slots) - Number(!!a.slots) ||
        a.id.localeCompare(b.id)
    )
  while (candidates.length) {
    const i = candidates.findIndex((t) =>
      t.after.every((k) => placed.has(k) || done.has(k))
    )
    if (i === -1) {
      break
    }
    const [t] = candidates.splice(i, 1)
    if (!t) {
      throw new Error(`No candidate at index ${i}`)
    }
    const n = duration(t)
    const floor = Math.max(
      Math.ceil(s.now),
      t.defer ?? -Infinity,
      ...t.after.map((k) => placed.get(k)?.end ?? -Infinity)
    )
    occupied.sort((a, b) => a[0] - b[0])
    const e = old.get(t.id)
    const start = keeps(t, e, floor)
      ? e.start
      : firstFit(allowed(t), occupied, floor, n)
    if (start === undefined) {
      issues.push({
        id: t.id,
        reason: 'no contiguous slot in scanned calendar window',
      })
    } else {
      reserve(t, start)
    }
  }
  for (const t of candidates) {
    issues.push({
      id: t.id,
      reason: 'missing, cyclic, or unplaced prerequisite',
    })
  }
  const blocks = [...placed.values()].toSorted((a, b) => a.start - b.start)
  const changes = diff(blocks, old, done)
  return {
    blocks,
    changes,
    issues,
    late,
    warnings,
    readyToApply: issues.length === 0,
  }
}
