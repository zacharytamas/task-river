import type { Interval } from './time.ts'

export const DEFAULT_MINUTES = 5

export type Task = {
  id: string
  title: string
  minutes?: number | null
  defer?: number | null
  due?: number | null
  after: string[]
  slots?: Interval[]
}
export type Block = { id: string; title: string; start: number; end: number }
export type Owned = Block & { eventId: string }
export type Snapshot = {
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
/** Preview placements and changes for a complete read-only scheduling snapshot. Times are epoch minutes. */
export default function preview(s: Snapshot) {
  if (!s.complete) throw Error('Partial snapshot. No change list.')
  const byId = new Map(s.tasks.map((t) => [t.id, t])),
    done = new Set(s.completed),
    old = new Map(s.owned.map((e) => [e.id, e]))
  if (
    byId.size !== s.tasks.length ||
    old.size !== s.owned.length ||
    new Set(s.owned.map((e) => e.eventId)).size !== old.size ||
    s.tasks.some((t) => done.has(t.id))
  )
    throw Error('Ambiguous identity')
  const windows = s.windows.slice().sort((a, b) => a[0] - b[0])
  const duration = (t: Task) => t.minutes ?? DEFAULT_MINUTES
  if (
    !Number.isFinite(s.now) ||
    [...windows, ...s.busy].some(
      ([a, b]) => !Number.isFinite(a) || !Number.isFinite(b) || a >= b,
    ) ||
    windows.some(([a], i) => i > 0 && a < windows[i - 1]![1])
  )
    throw Error('Invalid calendar intervals')
  if (
    s.tasks.some(
      (t) =>
        !Number.isFinite(duration(t)) ||
        duration(t) <= 0 ||
        [t.defer, t.due].some((x) => x != null && !Number.isFinite(x)),
    )
  )
    throw Error('Invalid task dates or estimate')
  const placed = new Map<string, Block>(),
    occupied = s.busy.slice(),
    issues: { id: string; reason: string }[] = [],
    late: string[] = []
  // No inference of completion from absence. Unresolved identities keep their time.
  for (const e of old.values())
    if (!byId.has(e.id) && !done.has(e.id)) {
      occupied.push([e.start, e.end])
      issues.push({ id: e.id, reason: 'unresolved prior event' })
    }
  const allowed = (t: Task): Interval[] =>
    t.slots === undefined
      ? windows
      : windows
          .flatMap(([l, r]) =>
            t
              .slots!.map(([a, b]): Interval => [Math.max(a, l), Math.min(b, r)])
              .filter(([a, b]) => a < b),
          )
          .sort((a, b) => a[0] - b[0])
  const bounds = (t: Task, a: number, b: number) => allowed(t).some(([l, r]) => a >= l && b <= r)
  const free = (a: number, b: number) => occupied.every(([l, r]) => b <= l || a >= r)
  const reserve = (t: Task, a: number) => {
    const end = a + duration(t)
    placed.set(t.id, { id: t.id, title: t.title, start: a, end })
    occupied.push([a, end])
    if (t.due != null && end > t.due) late.push(t.id)
  }
  const warnings: string[] = []
  for (const t of s.tasks) {
    const e = old.get(t.id)
    if (!e || !(e.start <= s.now && s.now < e.end)) continue
    if (
      !bounds(t, e.start, e.end) ||
      !free(e.start, e.end) ||
      e.start < (t.defer ?? -Infinity) ||
      t.after.some((id) => !done.has(id))
    )
      warnings.push('Active event conflicts with current constraints: ' + t.id)
    placed.set(t.id, { id: e.id, title: e.title, start: e.start, end: e.end })
    occupied.push([e.start, e.end])
    if (t.due != null && e.end > t.due) late.push(t.id)
  }
  const rank = new Map(s.tasks.map((t) => [t.id, t.due ?? Infinity]))
  if (s.policy !== 'direct')
    for (let i = 0; i < s.tasks.length; i++) {
      let changed = false
      for (const t of s.tasks)
        for (const id of t.after) {
          const priority = rank.get(t.id)! - duration(t)
          if (priority < (rank.get(id) ?? -Infinity)) {
            rank.set(id, priority)
            changed = true
          }
        }
      if (!changed) break
    }
  const remaining = s.tasks.filter((t) => !placed.has(t.id))
  const candidates = remaining
    .slice()
    .sort(
      (a, b) =>
        rank.get(a.id)! - rank.get(b.id)! ||
        Number(!!b.slots) - Number(!!a.slots) ||
        a.id.localeCompare(b.id),
    )
  while (candidates.length) {
    const i = candidates.findIndex((t) => t.after.every((k) => placed.has(k) || done.has(k)))
    if (i < 0) break
    const t = candidates.splice(i, 1)[0]!
    const n = duration(t),
      floor = Math.max(
        Math.ceil(s.now),
        t.defer ?? -Infinity,
        ...t.after.map((k) => placed.get(k)?.end ?? -Infinity),
      )
    let start: number | undefined
    occupied.sort((a, b) => a[0] - b[0])
    for (const [left, right] of allowed(t)) {
      let a = Math.max(left, floor)
      for (const [l, r] of occupied) {
        if (a + n <= l) break
        if (r > a) a = r
      }
      if (a + n <= right) {
        start = a
        break
      }
    }
    const e = old.get(t.id)
    if (
      e &&
      e.start > s.now &&
      e.start >= floor &&
      e.end - e.start === n &&
      bounds(t, e.start, e.end) &&
      free(e.start, e.end) &&
      e.end <= rank.get(t.id)!
    )
      start = e.start
    if (start === undefined)
      issues.push({ id: t.id, reason: 'no contiguous slot in scanned calendar window' })
    else reserve(t, start)
  }
  for (const t of candidates)
    issues.push({ id: t.id, reason: 'missing, cyclic, or unplaced prerequisite' })
  const blocks = [...placed.values()].sort((a, b) => a.start - b.start)
  const changes: Change[] = []
  for (const b of blocks) {
    const e = old.get(b.id)
    if (!e) changes.push({ kind: 'create', id: b.id, block: b })
    else if (e.start !== b.start || e.end !== b.end || e.title !== b.title)
      changes.push({ kind: 'update', id: b.id, eventId: e.eventId, block: b })
  }
  for (const e of old.values())
    if (done.has(e.id)) changes.push({ kind: 'remove', id: e.id, eventId: e.eventId })
  return { blocks, changes, issues, late, warnings, readyToApply: issues.length === 0 }
}
