import preview from './preview.ts'
import type { Block, Change, Owned, Task } from './preview.ts'
import type { Interval } from './time.ts'

export interface CalendarEvent {
  eventId: string
  title: string
  start: number
  end: number
  description: string | null
  calendars: string[]
}
export interface Intent {
  id: string
  key: string
  eventId?: string | null
  uncertain?: boolean
}
export interface Tracked {
  id: string
  status: string
}
export interface SyncInput {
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
// Split events into owned blocks and busy time. Throws on any ownership doubt.
const claim = (events: CalendarEvent[], intents: Intent[]) => {
  const seen = new Set<string>()
  const owned: Owned[] = []
  const busy: Interval[] = []
  const recover: { id: string; eventId: string }[] = []
  const keys = new Map<string | null, Intent>(
    intents.map((x) => [marker(x.key), x])
  )
  if (
    keys.size !== intents.length ||
    new Set(intents.map((x) => x.id)).size !== intents.length
  ) {
    throw new Error('Ambiguous intent')
  }
  for (const e of events) {
    const intent =
      e.calendars.length === 1 && e.calendars[0] === river
        ? keys.get(e.description)
        : null
    if (!intent) {
      busy.push([e.start, e.end])
      continue
    }
    if (
      seen.has(intent.id) ||
      (intent.eventId && intent.eventId !== e.eventId)
    ) {
      throw new Error('Ambiguous ownership')
    }
    seen.add(intent.id)
    if (!intent.eventId) {
      recover.push({ id: intent.id, eventId: e.eventId })
    }
    owned.push({
      id: intent.id,
      title: e.title,
      start: e.start,
      end: e.end,
      eventId: e.eventId,
    })
  }
  for (const i of intents) {
    if (i.eventId && !seen.has(i.id)) {
      throw new Error('Mapped event absent from verified inventory')
    }
    if (!i.eventId && !seen.has(i.id) && i.uncertain) {
      throw new Error('Unconfirmed prior create; reconcile before retry')
    }
  }
  return { owned, busy, recover }
}
// Take up to five changes from pending, in order, that do not overlap the evolving state. Mutates pending.
const take = (pending: Change[], owned: Owned[]) => {
  const state = new Map<string, Block>(owned.map((e) => [e.id, e]))
  const batch: Change[] = []
  while (batch.length < 5 && pending.length) {
    const ix = pending.findIndex(
      (c) =>
        c.kind === 'remove' ||
        ![...state.values()].some((b) => b.id !== c.id && overlaps(b, c.block))
    )
    if (ix === -1) {
      break
    }
    const [c] = pending.splice(ix, 1) as [Change]
    batch.push(c)
    if (c.kind === 'remove') {
      state.delete(c.id)
    } else {
      state.set(c.id, c.block)
    }
  }
  return batch
}
// intents are durable before any hypothetical create. A title is never an ownership claim.
export const sync = ({
  now,
  windows,
  tasks,
  events,
  tracked = [],
  intents = [],
  complete = true,
  retryAt = 0,
}: SyncInput) => {
  if (!complete) {
    throw new Error('Incomplete snapshot')
  }
  const done = new Set(
    tracked.filter((x) => x.status === 'completed').map((x) => x.id)
  )
  const { owned, busy, recover } = claim(events, intents)
  const plan = preview({
    now,
    windows,
    tasks,
    owned,
    busy,
    completed: [...done],
    complete: true,
  })
  const warnings = [...plan.warnings]
  const last = windows.at(-1)
  if (!last) {
    throw new Error('No scheduling window')
  }
  const [, horizon] = last
  const delta = plan.changes.filter(
    (c) => c.kind === 'remove' || c.block.start < horizon
  )
  const pending = delta.toSorted(
    (a, b) =>
      Number(b.kind === 'remove') - Number(a.kind === 'remove') ||
      (a.block?.start ?? 0) - (b.block?.start ?? 0)
  )
  const batch = now >= retryAt ? take(pending, owned) : []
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
