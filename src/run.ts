// First-run live rehearsal only: no prior writes and therefore no local ownership ledger.
import { bridge } from './bridge.ts'
import { margin } from './margin.ts'
import { river, sync } from './sync.ts'
import type { CalendarEvent } from './sync.ts'
import { localDay, nextDay, instant, interval, localZone } from './time.ts'
import type { EventRow, Interval } from './time.ts'

// Shapes the Executor scripts below return. Trusted as-is, not validated at runtime.
interface OmniTask {
  id: string
  name: string
  estimatedMinutes: number | null
  effectiveDeferDate: string | null
  effectiveDueDate: string | null
  predecessorIds: string[]
  availability: { blocked: boolean; reasons: string[] }
}
interface OmniRead {
  evening: string[]
  tasks: OmniTask[]
  target: number
}
interface EventRead {
  id: string
  title: string
  description: string | null
  calendars: string[]
  time: EventRow
}
const read = await bridge()
const now = Date.now() / 60_000
const today = localDay(now)
const days = [today, nextDay(today)]
const iso = (t: number) =>
  new Date(t * 60_000).toISOString().replace('.000Z', 'Z')
const windows = days.map((d): Interval => [
  instant(`${d}T06:00:00`, localZone),
  instant(`${d}T23:00:00`, localZone),
])
const s: OmniRead = await read(
  `const [s,c,tag]=await Promise.all([tools.swiss.org.swiss.omnifocus_schedule_snapshot({}),tools.fastmail.org.zacharyfastmail.list_calendars({}),tools.swiss.org.swiss.omnifocus_find_tasks({tag:"fgwMbsDcY56"})]);const matches=unpack(tag);if(matches.omitted!==0||!Array.isArray(matches.tasks))throw Error("Incomplete evening tag read");const v=unpack(c);return {evening:matches.tasks.map(t=>t.id),tasks:unpack(s).tasks,target:(v.calendars??v).filter(x=>x.id==='C4B26'&&x.name==='Task River').length}`
)
if (s.target !== 1) {
  throw new Error('Target calendar changed')
}
const lists: EventRead[][] = await Promise.all(
  days.map((d) => {
    const bounds = {
      after: iso(instant(d, localZone)),
      before: iso(instant(nextDay(d), localZone)),
      limit: 100,
    }
    return read(
      `const v=unpack(await tools.fastmail.org.zacharyfastmail.search_events(${JSON.stringify(bounds)}));const rows=v.events??v;if(!Array.isArray(rows)||rows.length>=50||v.hasMore||v.omitted||v.nextPageToken)throw Error('Incomplete page');return rows.map(e=>({id:e.id,title:e.title,description:e.calendarIds?.C4B26?e.description:null,calendars:Object.keys(e.calendarIds),time:[e.start,e.duration,e.timeZone,!!e.isAllDay]}))`
    )
  })
)
const events = new Map<string, CalendarEvent>()
for (const list of lists) {
  for (const e of list) {
    const [start, end] = interval(e.time)
    if (end <= start) {
      continue
    }
    if (
      e.calendars.includes(river) &&
      e.description?.startsWith('task-river:v1:')
    ) {
      throw new Error('Existing marked event: ledger required')
    }
    events.set(`${e.id}|${start}`, { ...e, eventId: e.id, start, end })
  }
}
const held = new Set(
  s.tasks
    .filter(
      (t) =>
        t.availability.blocked &&
        (!t.availability.reasons.length ||
          t.availability.reasons.some(
            (r) => !['deferred', 'predecessor'].includes(r)
          ))
    )
    .map((t) => t.id)
)
for (let n = -1; n !== held.size;) {
  n = held.size
  for (const t of s.tasks) {
    if (t.predecessorIds.some((k) => held.has(k))) {
      held.add(t.id)
    }
  }
}
const slots = days.map((d): Interval => [
  instant(`${d}T18:00:00`, localZone),
  instant(`${d}T23:00:00`, localZone),
])
const tasks = s.tasks
  .filter((t) => !held.has(t.id))
  .map((t) => ({
    id: t.id,
    title: t.name,
    minutes: t.estimatedMinutes,
    defer: t.effectiveDeferDate
      ? instant(t.effectiveDeferDate, localZone)
      : null,
    due: t.effectiveDueDate ? instant(t.effectiveDueDate, localZone) : null,
    slots: s.evening.includes(t.id) ? slots : undefined,
    after: t.predecessorIds,
  }))
const p = sync({ now, windows, tasks, events: [...events.values()] })
if (p.blocks.length + p.issues.length + held.size !== s.tasks.length) {
  throw new Error('Missing task')
}
const eveningBlocks = p.blocks.filter((b) => s.evening.includes(b.id))
if (
  eveningBlocks.some((b) => !slots.some(([a, z]) => a <= b.start && b.end <= z))
) {
  throw new Error('Evening placement escaped window')
}
console.log(
  JSON.stringify(
    {
      margin: margin({ now, windows, tasks, events, s, p, days }),
      eveningMatched: s.tasks.filter((t) => s.evening.includes(t.id)).length,
      eveningPlaced: eveningBlocks.length,
      eveningStarts: eveningBlocks.map((b) => iso(b.start)),
      mode: 'read-only; no write API',
      days,
      source: s.tasks.length,
      held: held.size,
      notPlacedInWindow: p.issues.length,
      inWindow: p.blocks.length,
      calendarIntervals: events.size,
      currentTargetEvents: [...events.values()].filter((e) =>
        e.calendars.includes(river)
      ).length,
      wouldCreate: p.delta.filter((c) => c.kind === 'create').length,
      wouldUpdate: p.delta.filter((c) => c.kind === 'update').length,
      wouldRemove: p.delta.filter((c) => c.kind === 'remove').length,
      firstBatch: p.batch.length,
      remaining: p.pending,
    },
    null,
    2
  )
)
