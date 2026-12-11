import { Option } from 'effect'
import { describe, expect, it } from 'vitest'

import {
  action,
  at,
  id,
  MONDAY_8AM,
  planInput,
  span,
} from '#domain/fixtures.ts'
import type { PlanInput } from '#domain/plan.ts'
import { assess } from '#domain/pressure.ts'

const run = (input: Partial<PlanInput> & Pick<PlanInput, 'now' | 'actions'>) =>
  assess(planInput(input))

const due = (wall: string) => ({ effectiveDueDate: Option.some(at(wall)) })

describe('the signal', () => {
  it('is ROOM when the work fits with time to spare', () => {
    const pressure = run({
      now: MONDAY_8AM,
      actions: [action('a', { minutes: 30 })],
    })
    expect(pressure.signal).toBe('ROOM')
    expect(pressure.windows[0]).toStrictEqual({
      day: '2026-12-14',
      window: 'day',
      freeMinutes: 870,
      largestMinutes: 870,
      blocks: 1,
      tight: false,
    })
  })

  // PRD example: the evening-only task can't fit tonight, and the next evening misses its due time.
  it('is SLIPPING and names the miss when the plan finishes late', () => {
    const pressure = run({
      now: at('2026-12-14T12:00'),
      evening: new Set([id('e')]),
      busy: [span('2026-12-14T18:00', '2026-12-14T22:40')],
      actions: [action('e', { minutes: 30, ...due('2026-12-14T23:00') })],
    })
    expect(pressure.signal).toBe('SLIPPING')
    expect(pressure.misses).toStrictEqual([
      {
        _tag: 'Late',
        id: id('e'),
        due: at('2026-12-14T23:00'),
        finish: at('2026-12-15T18:30'),
      },
    ])
    expect(pressure.scenario.misses).toStrictEqual([])
  })

  it('is SLIPPING and says why when a deadline has no planned finish', () => {
    const pressure = run({
      now: MONDAY_8AM,
      actions: [
        action('held', {
          ...due('2026-12-15T17:00'),
          availability: { blocked: true, reasons: ['onHold'] },
        }),
      ],
    })
    expect(pressure.signal).toBe('SLIPPING')
    expect(pressure.misses).toStrictEqual([
      {
        _tag: 'NoFinish',
        id: id('held'),
        due: at('2026-12-15T17:00'),
        placement: { _tag: 'Unplaceable', reason: { _tag: 'OnHold' } },
      },
    ])
  })

  it('keeps overdue work apart from newly threatened deadlines', () => {
    const pressure = run({
      now: MONDAY_8AM,
      actions: [action('late', { minutes: 30, ...due('2026-12-12T17:00') })],
    })
    expect(pressure.signal).toBe('ROOM')
    expect(pressure.misses).toStrictEqual([])
    expect(pressure.overdue.map((o) => o.id)).toStrictEqual([id('late')])
  })

  it('does not call work rolling to tomorrow a miss', () => {
    const pressure = run({
      now: MONDAY_8AM,
      busy: [span('2026-12-14T08:00', '2026-12-14T23:00')],
      actions: [action('a', { minutes: 30 })],
    })
    expect(pressure.signal).toBe('ROOM')
  })

  it('is TIGHT when a window with work in it is nearly full', () => {
    const pressure = run({
      now: at('2026-12-14T12:00'),
      evening: new Set([id('e')]),
      busy: [span('2026-12-14T18:30', '2026-12-14T23:00')],
      actions: [action('e', { minutes: 30 })],
    })
    expect(pressure.signal).toBe('TIGHT')
  })

  it('is TIGHT when a task has no slot, even without a deadline', () => {
    const pressure = run({
      now: MONDAY_8AM,
      evening: new Set([id('e')]),
      actions: [action('e', { minutes: 6 * 60 })],
    })
    expect(pressure.signal).toBe('TIGHT')
    expect(pressure.noSlot).toStrictEqual([id('e')])
  })
})

describe('windows', () => {
  it('reports the evening on its own, so free time at noon cannot hide a full evening', () => {
    const pressure = run({
      now: at('2026-12-14T12:00'),
      evening: new Set([id('e')]),
      busy: [span('2026-12-14T18:30', '2026-12-14T23:00')],
      actions: [action('e', { minutes: 30 })],
    })
    const [day, evening] = pressure.windows
    expect([day?.window, day?.freeMinutes, day?.tight]).toStrictEqual([
      'day',
      360,
      false,
    ])
    expect([
      evening?.window,
      evening?.freeMinutes,
      evening?.tight,
    ]).toStrictEqual(['evening', 0, true])
  })

  it('separates total free time from the largest opening and ignores slivers', () => {
    const pressure = run({
      now: MONDAY_8AM,
      busy: [
        span('2026-12-14T08:00', '2026-12-14T21:00'),
        span('2026-12-14T21:30', '2026-12-14T22:00'),
        span('2026-12-14T22:20', '2026-12-14T22:57'),
      ],
      actions: [],
    })
    expect(pressure.windows[0]).toMatchObject({
      freeMinutes: 50,
      largestMinutes: 30,
    })
  })

  it('drops windows that are already over', () => {
    const pressure = run({ now: at('2026-12-14T23:30'), actions: [] })
    expect(pressure.windows.map((w) => [w.day, w.window])).toStrictEqual([
      ['2026-12-15', 'day'],
      ['2026-12-15', 'evening'],
    ])
  })
})

describe('the ten-minute scenario', () => {
  it('reports deadlines that only longer unestimated tasks would miss', () => {
    const pressure = run({
      now: MONDAY_8AM,
      busy: [
        span('2026-12-14T08:00', '2026-12-14T09:00'),
        span('2026-12-14T09:10', '2026-12-14T12:00'),
      ],
      actions: [
        action('a', due('2026-12-14T09:10')),
        action('b', due('2026-12-14T09:10')),
      ],
    })
    expect(pressure.misses).toStrictEqual([])
    expect(pressure.signal).toBe('TIGHT')
    expect(pressure.scenario).toStrictEqual({
      defaultMinutes: 10,
      unestimated: 2,
      misses: [
        {
          _tag: 'Late',
          id: id('b'),
          due: at('2026-12-14T09:10'),
          finish: at('2026-12-14T12:10'),
        },
      ],
      pushedOut: [],
    })
  })

  it('reports scheduled work a longer default would push to another day', () => {
    const pressure = run({
      now: MONDAY_8AM,
      busy: [span('2026-12-14T08:00', '2026-12-14T22:50')],
      actions: [action('a'), action('b')],
    })
    expect(pressure.scenario.pushedOut).toStrictEqual([id('b')])
  })

  it('leaves explicit estimates alone', () => {
    const pressure = run({
      now: MONDAY_8AM,
      busy: [span('2026-12-14T08:00', '2026-12-14T22:50')],
      actions: [action('a', { minutes: 5 }), action('b', { minutes: 5 })],
    })
    expect(pressure.scenario).toMatchObject({ unestimated: 0, pushedOut: [] })
  })
})
