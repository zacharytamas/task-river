import { describe, expect, it } from 'vitest'

import { action, at, id, planInput, span } from '#domain/fixtures.ts'
import { plan } from '#domain/plan.ts'
import { assess } from '#domain/pressure.ts'
import { scheduleCatalog } from '#domain/schedule.ts'
import { report } from '#report.ts'
import cases from '#schedule-cases.json'
import definitions from '#schedules.json'

const schedules = scheduleCatalog(cases.schedules)
const configured = scheduleCatalog(definitions)

describe('day-specific schedule ranges', () => {
  it.each([
    {
      when: 'Monday keeps the Domestic gap',
      now: '2026-12-14T10:00',
      scheduleIds: ['domestic'],
      block: span('2026-12-14T17:00', '2026-12-14T17:30'),
    },
    {
      when: 'Saturday opens Domestic all day',
      now: '2026-12-19T10:00',
      scheduleIds: ['domestic'],
      block: span('2026-12-19T10:00', '2026-12-19T10:30'),
    },
    {
      when: 'Sunday opens Domestic all day',
      now: '2026-12-20T12:00',
      scheduleIds: ['domestic'],
      block: span('2026-12-20T12:00', '2026-12-20T12:30'),
    },
    {
      when: 'Saturday Domestic and Morning share the morning',
      now: '2026-12-19T10:00',
      scheduleIds: ['domestic', 'morning'],
      block: span('2026-12-19T10:00', '2026-12-19T10:30'),
    },
    {
      when: 'Monday Domestic and Morning overlap only before 09:00',
      now: '2026-12-14T10:00',
      scheduleIds: ['domestic', 'morning'],
      block: span('2026-12-15T06:00', '2026-12-15T06:30'),
    },
  ])('$when in the configured schedules', ({ now, scheduleIds, block }) => {
    const result = plan(
      planInput({
        schedules: configured,
        now: at(now),
        actions: [action('chore', { minutes: 30, scheduleIds })],
      })
    )
    expect(result.get(id('chore'))).toMatchObject({
      _tag: 'Scheduled',
      block,
    })
  })

  it('intersects per local date and conflicts only when no day of the week overlaps', () => {
    const input = planInput({
      now: at('2026-12-14T06:00'),
      schedules: scheduleCatalog({
        weekend: {
          name: 'Weekend',
          ranges: [['06:00', '07:00']],
          rangesByDay: { saturday: [['12:00', '14:00']], monday: [] },
        },
        lunch: { name: 'Lunch', ranges: [['12:00', '13:00']] },
        late: { name: 'Late', ranges: [['20:00', '21:00']] },
      }),
      actions: [
        action('errand', { scheduleIds: ['weekend'] }),
        action('picnic', { scheduleIds: ['weekend', 'lunch'] }),
        action('nap', { scheduleIds: ['late', 'weekend'] }),
      ],
    })
    const result = plan(input)
    expect(result.get(id('errand'))).toMatchObject({
      block: span('2026-12-15T06:00', '2026-12-15T06:05'),
    })
    expect(result.get(id('picnic'))).toMatchObject({
      block: span('2026-12-19T12:00', '2026-12-19T12:05'),
    })
    expect(result.get(id('nap'))).toMatchObject({
      reason: { _tag: 'ScheduleConflict', schedules: ['Late', 'Weekend'] },
    })
    expect(assess(input, result).scheduleConflicts).toStrictEqual(['nap'])
  })

  it.each([
    { rangesByDay: { funday: [] }, error: /excess property[\s\S]*funday/u },
    { rangesByDay: { Monday: [] }, error: /excess property[\s\S]*Monday/u },
    { rangesByDay: { mon: [] }, error: /excess property[\s\S]*mon/u },
    {
      rangesByDay: { monday: [['09:00', '08:00']] },
      error: /invalid schedule/iu,
    },
    {
      rangesByDay: { monday: [['07:60', '08:00']] },
      error: /monday/u,
    },
    { rangesByDay: { sunday: ['06:00'] }, error: /sunday/u },
  ])('rejects the day overrides $rangesByDay', ({ rangesByDay, error }) => {
    expect(() =>
      scheduleCatalog({
        invalid: { name: 'Invalid', ranges: [['06:00', '07:00']], rangesByDay },
      })
    ).toThrow(error)
  })

  it('rejects a misspelled override field instead of using the defaults', () => {
    expect(() =>
      scheduleCatalog({
        chores: {
          name: 'Chores',
          ranges: [['06:00', '07:00']],
          rangesbyday: { sunday: [] },
        },
      })
    ).toThrow(/rangesbyday/u)
  })

  it('requires default ranges even with overrides', () => {
    expect(() =>
      scheduleCatalog({
        invalid: { name: 'Invalid', rangesByDay: { sunday: [] } },
      })
    ).toThrow(/ranges/u)
  })
})

describe('schedule acceptance contract', () => {
  it.each(cases.cases)('$name', ({ now, tasks, starts, conflicts, noSlot }) => {
    const input = planInput({
      schedules,
      now: at(`2026-12-14T${now}`),
      actions: tasks.map((task) =>
        action(task.id, {
          minutes: task.minutes,
          scheduleIds: task.scheduleIds,
        })
      ),
    })
    const result = plan(input)
    const pressure = assess(input, result)
    expect(pressure.noSlot).toStrictEqual(noSlot ?? [])
    expect(pressure.scheduleConflicts).toStrictEqual(
      Object.keys(conflicts ?? {})
    )
    expect([...result.keys()].toSorted()).toStrictEqual(
      [
        ...Object.keys(starts),
        ...Object.keys(conflicts ?? {}),
        ...(noSlot ?? []),
      ].toSorted()
    )
    for (const [key, start] of Object.entries(starts)) {
      const time = start.replace('tomorrow ', '')
      const date = start === time ? '2026-12-14' : '2026-12-15'
      expect(result.get(id(key))).toMatchObject({
        _tag: 'Scheduled',
        block: { start: at(`${date}T${time}`) },
      })
    }
    for (const [key, ids] of Object.entries(conflicts ?? {})) {
      const names = ids.map((keyId) => schedules.get(keyId)?.name).toSorted()
      expect(result.get(id(key))).toMatchObject({
        _tag: 'Unplaceable',
        reason: { _tag: 'ScheduleConflict', schedules: names },
      })
      const text = report({
        ...input,
        placements: result,
        pressure,
      })
      expect(text.split('\n')[0]).toContain(names.join(' and '))
    }
    for (const key of noSlot ?? []) {
      expect(result.get(id(key))).toMatchObject({
        _tag: 'Unplaceable',
        reason: { _tag: 'NoSlot' },
      })
    }
  })
})

describe('schedule rules', () => {
  it('combines adjacent and overlapping ranges once and preserves the gap', () => {
    const input = planInput({
      now: at('2026-12-14T06:00'),
      schedules: scheduleCatalog({
        study: {
          name: 'Study',
          ranges: [
            ['07:00', '08:00'],
            ['06:00', '06:45'],
            ['06:30', '07:00'],
            ['21:00', '21:45'],
          ],
        },
      }),
      actions: [
        action('review', { minutes: 90, scheduleIds: ['study', 'study'] }),
      ],
    })
    const result = plan(input)
    expect(result.get(id('review'))).toMatchObject({
      block: span('2026-12-14T06:00', '2026-12-14T07:30'),
    })
    expect(
      assess(input, result).windows.filter(
        (w) => w.day === '2026-12-14' && w.window === 'Study'
      )
    ).toStrictEqual([
      {
        day: '2026-12-14',
        window: 'Study',
        freeMinutes: 75,
        largestMinutes: 45,
        blocks: 1,
        tight: false,
      },
    ])
  })

  it('keeps active work and moves invalid future bookings after a schedule change', () => {
    const active = span('2026-12-14T08:00', '2026-12-14T08:30')
    const result = plan(
      planInput({
        schedules,
        now: at('2026-12-14T08:15'),
        actions: ['active', 'future'].map((name) =>
          action(name, { minutes: 30, scheduleIds: ['hygiene', 'bedtime'] })
        ),
        savedBlocks: new Map([
          [id('active'), active],
          [id('future'), span('2026-12-14T09:00', '2026-12-14T09:30')],
        ]),
      })
    )
    expect(result.get(id('active'))).toStrictEqual({
      _tag: 'Active',
      block: active,
      conflicts: ['outsideWindow'],
      scheduleNames: ['Bedtime', 'Hygiene'],
    })
    expect(result.get(id('future'))).toMatchObject({
      block: span('2026-12-14T21:00', '2026-12-14T21:30'),
    })
  })

  it('breaks deadline ties by allowed time even with one schedule each', () => {
    const input = planInput({
      schedules,
      now: at('2026-12-14T06:55'),
      actions: [
        action('vitamins', { scheduleIds: ['morning'] }),
        action('brush', { scheduleIds: ['hygiene'] }),
      ],
    })
    expect(plan(input).get(id('brush'))).toMatchObject({
      block: span('2026-12-14T06:55', '2026-12-14T07:00'),
    })
  })

  it.each(
    [
      [],
      [['23:00', '06:00']],
      [['07:00', '07:00']],
      [['07:60', '08:00']],
      [['25:00', '25:30']],
    ].map((ranges) => ({ ranges }))
  )('rejects invalid ranges $ranges', ({ ranges }) => {
    expect(() =>
      scheduleCatalog({ invalid: { name: 'Invalid', ranges } })
    ).toThrow(/invalid/iu)
  })

  it('intersects both boundaries and uses the next range after a calendar conflict', () => {
    const input = planInput({
      now: at('2026-12-14T06:00'),
      schedules: scheduleCatalog({
        a: {
          name: 'A',
          ranges: [
            ['05:00', '08:00'],
            ['20:00', '22:00'],
          ],
        },
        b: {
          name: 'B',
          ranges: [
            ['07:00', '09:00'],
            ['21:00', '23:00'],
          ],
        },
      }),
      busy: [span('2026-12-14T07:00', '2026-12-14T07:45')],
      actions: [
        action('first', { minutes: 30, scheduleIds: ['a', 'b'] }),
        action('second', { minutes: 30, scheduleIds: ['b', 'a'] }),
      ],
    })
    const placements = plan(input)
    expect(placements.get(id('first'))).toMatchObject({
      block: span('2026-12-14T21:00', '2026-12-14T21:30'),
    })
    expect(placements.get(id('second'))).toMatchObject({
      block: span('2026-12-14T21:30', '2026-12-14T22:00'),
    })
    expect(
      assess(input, placements).windows.filter(
        (w) => w.day === '2026-12-14' && w.window === 'A and B'
      )
    ).toMatchObject([{ freeMinutes: 15, largestMinutes: 15, tight: true }])
  })

  it('keeps local hours across the spring clock change', () => {
    const input = planInput({
      now: at('2026-03-07T23:00'),
      schedules,
      actions: [action('brush', { scheduleIds: ['hygiene', 'morning'] })],
    })
    expect(plan(input).get(id('brush'))).toMatchObject({
      block: span('2026-03-08T06:00', '2026-03-08T06:05'),
    })
  })

  it('rejects unknown assignments instead of scheduling unrestricted work', () => {
    expect(() =>
      plan(
        planInput({
          schedules,
          now: at('2026-12-14T08:00'),
          actions: [action('task', { scheduleIds: ['missing'] })],
        })
      )
    ).toThrow('Unknown schedule')
  })
})
