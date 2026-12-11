import preview from './preview.ts'
export const river = 'C4B26'
export const marker = (key) => `task-river:v1:${key}`
const overlaps = (a, b) => a.start < b.end && a.end > b.start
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
}) {
  if (!complete) throw Error('Incomplete snapshot')
  const done = new Set(tracked.filter((x) => x.status === 'completed').map((x) => x.id)),
    seen = new Set(),
    owned = [],
    busy = [],
    recover = [],
    warnings = []
  const keys = new Map(intents.map((x) => [marker(x.key), x]))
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
  const horizon = windows.at(-1)[1]
  const delta = plan.changes.filter((c) => c.kind === 'remove' || c.block.start < horizon)
  const state = new Map(owned.map((e) => [e.id, e]))
  const pending = delta
    .slice()
    .sort(
      (a, b) =>
        Number(b.kind === 'remove') - Number(a.kind === 'remove') ||
        (a.block?.start ?? 0) - (b.block?.start ?? 0),
    )
  const batch = []
  while (batch.length < 5 && pending.length && now >= retryAt) {
    const ix = pending.findIndex(
      (c) =>
        c.kind === 'remove' ||
        ![...state.values()].some((b) => b.id !== c.id && overlaps(b, c.block)),
    )
    if (ix < 0) break
    const [c] = pending.splice(ix, 1)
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
