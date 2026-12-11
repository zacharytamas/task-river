import preview, { type Block, type Change, type Owned, type Task } from './preview.ts'
import type { Interval } from './time.ts'

export type CalendarEvent = {
  eventId: string
  title: string
  start: number
  end: number
  description: string | null
  calendars: string[]
}
export type Intent = { id: string; key: string; eventId?: string | null; uncertain?: boolean }
export type Tracked = { id: string; status: string }
export type SyncInput = {
  now: number
  windows: Interval[]
  tasks: Task[]
  events: CalendarEvent[]
  tracked?: Tracked[]
  intents?: Intent[]
  complete?: boolean
  retryAt?: number
}
export const river = 'C4B26'
export const marker = (key: string) => `task-river:v1:${key}`
const overlaps = (a: Block, b: Block) => a.start < b.end && a.end > b.start
// intents are durable before any hypothetical create. A title is never an ownership claim.
export function sync({
  now,
  windows,
  tasks,
  events,
  tracked = [],
  intents = [],
  complete = true,
  retryAt = 0,
}: SyncInput) {
  if (!complete) throw Error('Incomplete snapshot')
  const done = new Set(tracked.filter((x) => x.status === 'completed').map((x) => x.id)),
    seen = new Set<string>(),
    owned: Owned[] = [],
    busy: Interval[] = [],
    recover: { id: string; eventId: string }[] = [],
    warnings: string[] = []
  const keys = new Map<string | null, Intent>(intents.map((x) => [marker(x.key), x]))
  if (keys.size !== intents.length || new Set(intents.map((x) => x.id)).size !== intents.length)
    throw Error('Ambiguous intent')
  for (const e of events) {
    const intent =
      e.calendars.length === 1 && e.calendars[0] === river ? keys.get(e.description) : null
    if (!intent) {
      busy.push([e.start, e.end])
      continue
    }
    if (seen.has(intent.id) || (intent.eventId && intent.eventId !== e.eventId))
      throw Error('Ambiguous ownership')
    seen.add(intent.id)
    if (!intent.eventId) recover.push({ id: intent.id, eventId: e.eventId })
    owned.push({ id: intent.id, title: e.title, start: e.start, end: e.end, eventId: e.eventId })
  }
  for (const i of intents) {
    if (i.eventId && !seen.has(i.id)) throw Error('Mapped event absent from verified inventory')
    if (!i.eventId && !seen.has(i.id) && i.uncertain)
      throw Error('Unconfirmed prior create; reconcile before retry')
  }
  const plan = preview({ now, windows, tasks, owned, busy, completed: [...done], complete: true })
  warnings.push(...plan.warnings)
  const horizon = windows.at(-1)![1]
  const delta = plan.changes.filter((c) => c.kind === 'remove' || c.block.start < horizon)
  const state = new Map<string, Block>(owned.map((e) => [e.id, e]))
  const pending = delta
    .slice()
    .sort(
      (a, b) =>
        Number(b.kind === 'remove') - Number(a.kind === 'remove') ||
        (a.block?.start ?? 0) - (b.block?.start ?? 0),
    )
  const batch: Change[] = []
  while (batch.length < 5 && pending.length && now >= retryAt) {
    const ix = pending.findIndex(
      (c) =>
        c.kind === 'remove' ||
        ![...state.values()].some((b) => b.id !== c.id && overlaps(b, c.block)),
    )
    if (ix < 0) break
    const [c] = pending.splice(ix, 1) as [Change]
    batch.push(c)
    if (c.kind === 'remove') state.delete(c.id)
    else state.set(c.id, c.block)
  }
  return {
    blocks: plan.blocks,
    issues: plan.issues,
    warnings,
    delta,
    batch,
    recover,
    pending: pending.length,
    backoff: now < retryAt,
  }
}
