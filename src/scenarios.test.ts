import { describe, expect, it } from 'vitest'

import type { Change, Task } from './preview.ts'
import { sync, river, marker } from './sync.ts'
import type { CalendarEvent, Intent, SyncInput } from './sync.ts'

const task = (id: string, fields: Partial<Task> = {}): Task => ({
  id,
  title: id,
  minutes: 5,
  after: [],
  ...fields,
})
const intent = (id: string, eventId?: string): Intent => ({
  id,
  key: `unique-${id}`,
  eventId,
})
const event = (
  id: string,
  start: number,
  end: number,
  fields: Partial<CalendarEvent> = {}
): CalendarEvent => ({
  title: id,
  eventId: `cal-${id}`,
  start,
  end,
  description: marker(`unique-${id}`),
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
const a = event('A', 600, 630)
const b = task('B', { after: ['A'] })
const ia = intent('A', a.eventId)

describe(sync, () => {
  it('mid-block estimate, title and calendar changes do not move A or overlap its dependent', () => {
    const p = sync({
      ...base,
      tasks: [task('A', { minutes: 40, title: 'new A' }), b],
      events: [a, event('manual', 620, 625, { description: '' })],
      intents: [ia],
    })
    expect(p.blocks.map((x) => [x.title, x.start, x.end])).toStrictEqual([
      ['A', 600, 630],
      ['B', 630, 635],
    ])
    expect(p.warnings).toHaveLength(1)
    expect(p.batch.map((x) => x.id)).toStrictEqual(['B'])
  })

  it('confirmed completion releases the slot and removes only the owned event before filling it', () => {
    const p = sync({
      ...base,
      tasks: [b],
      events: [a, event('manual', 620, 625, { description: '' })],
      intents: [ia],
      tracked: [{ id: 'A', status: 'completed' }],
    })
    expect(
      p.batch.map((x) => [
        x.kind,
        x.id,
        x.eventId ?? null,
        x.block?.start ?? null,
      ])
    ).toStrictEqual([
      ['remove', 'A', 'cal-A', null],
      ['create', 'B', null, 615],
    ])
  })

  it('a valid future block stays put; at the exact end an unfinished task moves in place', () => {
    const p = sync({
      ...base,
      now: 630,
      tasks: [task('A', { minutes: 30 }), task('B', { due: 740 })],
      events: [a, event('B', 710, 715)],
      intents: [ia, intent('B', 'cal-B')],
    })
    expect(
      p.batch.map((x) => [x.kind, x.eventId, x.block?.start, x.block?.end])
    ).toStrictEqual([['update', 'cal-A', 630, 660]])
  })

  it.each([0, 1, 2, 3, 4, 5])(
    'crash after %i writes of a five-write batch, before mapping commit, converges without duplicates',
    (n) => {
      const tasks = Array.from({ length: 8 }, (_, i) => task(`item${i}`))
      const events: CalendarEvent[] = []
      const intents: Intent[] = []
      const apply = (c: Change, mapped: boolean) => {
        if (!c.block) {
          throw new Error(`${c.kind} ${c.id} has no block to write`)
        }
        const e = event(c.id, c.block.start, c.block.end)
        intents.push(intent(c.id, mapped ? e.eventId : undefined))
        events.push(e)
      }
      const run = () => sync({ ...base, tasks, events, intents })
      const first = run()
      expect(first.batch).toHaveLength(5)
      for (const c of first.batch.slice(0, n)) {
        apply(c, false)
      }
      const restart = run()
      expect(restart.recover).toHaveLength(n)
      for (const m of restart.recover) {
        const owner = intents.find((i) => i.id === m.id)
        if (!owner) {
          throw new Error(`recovered ${m.id} has no intent`)
        }
        owner.eventId = m.eventId
      }
      const batchSizes: number[] = []
      for (let k = 0; k < 3; k += 1) {
        const p = run()
        batchSizes.push(p.batch.length)
        for (const c of p.batch) {
          apply(c, true)
        }
      }
      expect(Math.max(...batchSizes)).toBeLessThanOrEqual(5)
      // One event per task, each id distinct: no create was sent twice.
      expect(events.map((e) => e.eventId).toSorted()).toStrictEqual(
        tasks.map((t) => `cal-${t.id}`).toSorted()
      )
      expect(run().delta).toStrictEqual([])
    }
  )

  it('wrong calendar and unmarked Task River events remain busy, never adopted by title', () => {
    const p = sync({
      ...base,
      tasks: [task('A')],
      intents: [intent('A')],
      events: [
        event('A', 615, 620, { calendars: ['other'] }),
        event('A', 620, 625, { description: '' }),
      ],
    })
    expect(p.recover).toStrictEqual([])
    expect(p.batch.map((x) => [x.kind, x.block?.start])).toStrictEqual([
      ['create', 625],
    ])
  })

  it('future releases, unknown status and the retry embargo send nothing', () => {
    expect(
      sync({ ...base, tasks: [task('later', { defer: 3000 })] }).batch
    ).toHaveLength(0)
    expect(
      sync({
        ...base,
        events: [a],
        intents: [ia],
        tracked: [{ id: 'A', status: 'notFound' }],
      }).batch
    ).toStrictEqual([])
    expect(
      sync({ ...base, tasks: [task('A')], retryAt: 620 }).batch
    ).toStrictEqual([])
  })

  it('ambiguous ownership, partial reads and uncertain prior creates refuse to plan', () => {
    expect(() =>
      sync({
        ...base,
        events: [a, { ...a, eventId: 'duplicate' }],
        intents: [ia],
      })
    ).toThrow('Ambiguous ownership')
    expect(() => sync({ ...base, complete: false })).toThrow(
      'Incomplete snapshot'
    )
    expect(() =>
      sync({ ...base, intents: [{ ...intent('A'), uncertain: true }] })
    ).toThrow('Unconfirmed prior create')
  })
})
