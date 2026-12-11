import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Change, Task } from './preview.ts'
import { sync, river, marker, type CalendarEvent, type Intent, type SyncInput } from './sync.ts'
const task = (id: string, fields: Partial<Task> = {}): Task => ({
  id,
  title: id,
  minutes: 5,
  after: [],
  ...fields,
})
const intent = (id: string, eventId?: string): Intent => ({ id, key: 'unique-' + id, eventId })
const event = (
  id: string,
  start: number,
  end: number,
  fields: Partial<CalendarEvent> = {},
): CalendarEvent => ({
  title: id,
  eventId: 'cal-' + id,
  start,
  end,
  description: marker('unique-' + id),
  calendars: [river],
  ...fields,
})
const base: SyncInput = {
  now: 615,
  windows: [
    [360, 1380],
    [1800, 2820],
  ],
  tasks: [],
  events: [],
  intents: [],
}
const a = event('A', 600, 630),
  b = task('B', { after: ['A'] }),
  ia = intent('A', a.eventId)
test('mid-block estimate, title and calendar changes do not move A or overlap its dependent', () => {
  const p = sync({
    ...base,
    tasks: [task('A', { minutes: 40, title: 'new A' }), b],
    events: [a, event('manual', 620, 625, { description: '' })],
    intents: [ia],
  })
  assert.deepEqual(
    p.blocks.map((x) => [x.title, x.start, x.end]),
    [
      ['A', 600, 630],
      ['B', 630, 635],
    ],
  )
  assert.equal(p.warnings.length, 1)
  assert.deepEqual(
    p.batch.map((x) => x.id),
    ['B'],
  )
})
test('confirmed completion releases the slot and removes only the owned event before filling it', () => {
  const p = sync({
    ...base,
    tasks: [b],
    events: [a, event('manual', 620, 625, { description: '' })],
    intents: [ia],
    tracked: [{ id: 'A', status: 'completed' }],
  })
  assert.deepEqual(
    p.batch.map((x) => [x.kind, x.id, x.eventId ?? null, x.block?.start ?? null]),
    [
      ['remove', 'A', 'cal-A', null],
      ['create', 'B', null, 615],
    ],
  )
})
test('a valid future block stays put; at the exact end an unfinished task moves in place', () => {
  const p = sync({
    ...base,
    now: 630,
    tasks: [task('A', { minutes: 30 }), task('B', { due: 740 })],
    events: [a, event('B', 710, 715)],
    intents: [ia, intent('B', 'cal-B')],
  })
  assert.deepEqual(
    p.batch.map((x) => [x.kind, x.eventId, x.block!.start, x.block!.end]),
    [['update', 'cal-A', 630, 660]],
  )
})
test('crash after any prefix of a five-write batch, before mapping commit, converges without duplicates', () => {
  for (let n = 0; n <= 5; n++) {
    const tasks = Array.from({ length: 8 }, (_, i) => task('item' + i))
    let events: CalendarEvent[] = [],
      intents: Intent[] = []
    const apply = (c: Change, mapped: boolean) => {
      const e = event(c.id, c.block!.start, c.block!.end)
      intents.push(intent(c.id, mapped ? e.eventId : undefined))
      events.push(e)
    }
    const run = () => sync({ ...base, tasks, events, intents })
    const first = run()
    assert.equal(first.batch.length, 5)
    first.batch.slice(0, n).forEach((c) => apply(c, false))
    const restart = run()
    assert.equal(restart.recover.length, n)
    for (const m of restart.recover) intents.find((i) => i.id === m.id)!.eventId = m.eventId
    for (let k = 0; k < 3; k++) {
      const p = run()
      assert(p.batch.length <= 5)
      p.batch.forEach((c) => apply(c, true))
    }
    assert.equal(events.length, 8)
    assert.equal(new Set(events.map((e) => e.eventId)).size, 8)
    assert.deepEqual(run().delta, [])
  }
})
test('wrong calendar and unmarked Task River events remain busy, never adopted by title', () => {
  const p = sync({
    ...base,
    tasks: [task('A')],
    intents: [intent('A')],
    events: [
      event('A', 615, 620, { calendars: ['other'] }),
      event('A', 620, 625, { description: '' }),
    ],
  })
  assert.deepEqual(p.recover, [])
  assert.deepEqual(
    p.batch.map((x) => [x.kind, x.block!.start]),
    [['create', 625]],
  )
})
test('future releases, ambiguous ownership, unknown status, partial reads and retry embargo', () => {
  assert.equal(sync({ ...base, tasks: [task('later', { defer: 3000 })] }).batch.length, 0)
  assert.throws(() => sync({ ...base, events: [a, { ...a, eventId: 'duplicate' }], intents: [ia] }))
  assert.deepEqual(
    sync({ ...base, events: [a], intents: [ia], tracked: [{ id: 'A', status: 'notFound' }] }).batch,
    [],
  )
  assert.throws(() => sync({ ...base, complete: false }))
  assert.deepEqual(sync({ ...base, tasks: [task('A')], retryAt: 620 }).batch, [])
  assert.throws(() => sync({ ...base, intents: [{ ...intent('A'), uncertain: true }] }))
})
