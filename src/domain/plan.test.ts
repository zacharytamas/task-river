import { Option } from 'effect'
import { describe, expect, it } from 'vitest'

import {
  action,
  at,
  id,
  MONDAY_8AM,
  planInput,
  show,
  span,
} from '#domain/fixtures.ts'
import { plan } from '#domain/plan.ts'
import type { PlanInput } from '#domain/plan.ts'

const run = (input: Partial<PlanInput> & Pick<PlanInput, 'now' | 'actions'>) =>
  plan(planInput(input))

describe('where blocks go', () => {
  it('an unestimated task gets the default duration at the first free minute', () => {
    const result = run({ now: MONDAY_8AM, actions: [action('a')] })
    expect(show(result.get(id('a')))).toStrictEqual({
      _tag: 'Scheduled',
      block: '2026-12-14T08:00–08:05',
    })
  })

  it('new blocks start on a five-minute mark', () => {
    const result = run({
      now: at('2026-12-14T08:01'),
      busy: [span('2026-12-14T09:00', '2026-12-14T09:17')],
      actions: [
        action('now', { minutes: 7 }),
        action('after-meeting', { minutes: 50 }),
        action('deferred', {
          effectiveDeferDate: Option.some(at('2026-12-14T13:02')),
        }),
      ],
    })
    expect(
      ['now', 'after-meeting', 'deferred'].map((k) => show(result.get(id(k))))
    ).toStrictEqual([
      { _tag: 'Scheduled', block: '2026-12-14T08:05–08:12' },
      { _tag: 'Scheduled', block: '2026-12-14T09:20–10:10' },
      { _tag: 'Scheduled', block: '2026-12-14T13:05–13:10' },
    ])
  })

  it('the ten-minute scenario changes only unestimated tasks', () => {
    const result = run({
      now: MONDAY_8AM,
      actions: [action('a'), action('b', { minutes: 30 })],
      defaultMinutes: 10,
    })
    expect([
      show(result.get(id('a'))),
      show(result.get(id('b'))),
    ]).toStrictEqual([
      { _tag: 'Scheduled', block: '2026-12-14T08:00–08:10' },
      { _tag: 'Scheduled', block: '2026-12-14T08:10–08:40' },
    ])
  })

  it('nothing starts before 06:00 or runs past 23:00', () => {
    const result = run({
      now: at('2026-12-14T22:50'),
      actions: [action('a', { minutes: 15 })],
    })
    expect(show(result.get(id('a')))).toStrictEqual({
      _tag: 'Scheduled',
      block: '2026-12-15T06:00–06:15',
    })
  })

  it('blocks go around busy commitments', () => {
    const result = run({
      now: MONDAY_8AM,
      actions: [action('a', { minutes: 30 })],
      busy: [
        span('2026-12-14T08:00', '2026-12-14T08:20'),
        span('2026-12-14T08:40', '2026-12-14T09:00'),
      ],
    })
    expect(show(result.get(id('a')))).toStrictEqual({
      _tag: 'Scheduled',
      block: '2026-12-14T09:00–09:30',
    })
  })

  it('a block waits for its defer time', () => {
    const result = run({
      now: MONDAY_8AM,
      actions: [
        action('a', {
          effectiveDeferDate: Option.some(at('2026-12-14T13:00')),
        }),
      ],
    })
    expect(show(result.get(id('a')))).toStrictEqual({
      _tag: 'Scheduled',
      block: '2026-12-14T13:00–13:05',
    })
  })

  it('a dependent starts after its predecessor ends; parallel siblings do not wait', () => {
    const result = run({
      now: MONDAY_8AM,
      busy: [span('2026-12-14T08:30', '2026-12-14T09:00')],
      actions: [
        action('first', { minutes: 20 }),
        action('second', { minutes: 20, predecessorIds: [id('first')] }),
        action('sibling', { minutes: 5 }),
      ],
    })
    expect(
      ['first', 'sibling', 'second'].map((k) => show(result.get(id(k))))
    ).toStrictEqual([
      { _tag: 'Scheduled', block: '2026-12-14T08:00–08:20' },
      { _tag: 'Scheduled', block: '2026-12-14T08:20–08:25' },
      { _tag: 'Scheduled', block: '2026-12-14T09:00–09:20' },
    ])
  })

  it('work past tomorrow is marked for later', () => {
    const result = run({
      now: MONDAY_8AM,
      actions: [
        action('a', {
          effectiveDeferDate: Option.some(at('2026-12-17T09:00')),
        }),
      ],
    })
    expect(show(result.get(id('a')))).toStrictEqual({
      _tag: 'Later',
      block: '2026-12-17T09:00–09:05',
    })
  })

  it('a defer date past the planning window waits, along with its dependents', () => {
    const until = at('2027-01-15T09:00')
    const result = run({
      now: MONDAY_8AM,
      actions: [
        action('a', { effectiveDeferDate: Option.some(until) }),
        action('b', { predecessorIds: [id('a')] }),
      ],
    })
    expect(result.get(id('a'))).toStrictEqual({ _tag: 'Waiting', until })
    expect(result.get(id('b'))).toStrictEqual({ _tag: 'Waiting', until })
  })
})

describe('evening-only work', () => {
  // PRD example: tonight has only a 20-minute opening and the afternoon is empty.
  it('skips a too-short evening opening and leaves the afternoon free', () => {
    const result = run({
      now: at('2026-12-14T12:00'),
      busy: [span('2026-12-14T17:00', '2026-12-14T22:40')],
      actions: [action('e', { scheduleIds: ['evening'], minutes: 30 })],
    })
    expect(show(result.get(id('e')))).toStrictEqual({
      _tag: 'Scheduled',
      block: '2026-12-15T17:00–17:30',
    })
  })

  it('has no daytime fallback, even when overdue', () => {
    const result = run({
      now: at('2026-12-14T12:00'),
      actions: [
        action('e', {
          scheduleIds: ['evening'],
          effectiveDueDate: Option.some(at('2026-12-13T12:00')),
        }),
      ],
    })
    expect(show(result.get(id('e')))).toStrictEqual({
      _tag: 'Scheduled',
      block: '2026-12-14T17:00–17:05',
    })
  })

  it('fits a six-hour task exactly into a weekend evening', () => {
    const result = run({
      now: at('2026-12-19T12:00'),
      actions: [action('e', { scheduleIds: ['evening'], minutes: 6 * 60 })],
    })
    expect(show(result.get(id('e')))).toStrictEqual({
      _tag: 'Scheduled',
      block: '2026-12-19T17:00–23:00',
    })
  })

  it('reports when no evening in the window can hold it', () => {
    const result = run({
      now: MONDAY_8AM,
      actions: [action('e', { scheduleIds: ['evening'], minutes: 6 * 60 + 1 })],
    })
    expect(result.get(id('e'))).toStrictEqual({
      _tag: 'Unplaceable',
      reason: { _tag: 'NoSlot', schedules: ['Evening'] },
    })
  })
})

describe('deadlines', () => {
  // PRD example: the submission has a deadline, its preparation has none, and unrelated work
  // could take the only opening.
  it('preparation inherits the urgency of the submission it unlocks', () => {
    const result = run({
      now: MONDAY_8AM,
      busy: [
        span('2026-12-14T08:00', '2026-12-14T09:00'),
        span('2026-12-14T09:20', '2026-12-14T12:00'),
      ],
      actions: [
        action('unrelated', { minutes: 10 }),
        action('prepare', { minutes: 10 }),
        action('submit', {
          minutes: 10,
          predecessorIds: [id('prepare')],
          effectiveDueDate: Option.some(at('2026-12-14T09:30')),
        }),
      ],
    })
    expect(show(result.get(id('prepare')))).toStrictEqual({
      _tag: 'Scheduled',
      block: '2026-12-14T09:00–09:10',
    })
    expect(show(result.get(id('submit')))).toStrictEqual({
      _tag: 'Scheduled',
      block: '2026-12-14T09:10–09:20',
    })
    expect(show(result.get(id('unrelated')))).toStrictEqual({
      _tag: 'Scheduled',
      block: '2026-12-14T12:00–12:10',
    })
  })

  it('passes deadlines through a held task without scheduling it', () => {
    const result = run({
      now: MONDAY_8AM,
      actions: [
        action('unrelated', { minutes: 90 }),
        action('prep', { minutes: 30 }),
        action('held', {
          minutes: 30,
          predecessorIds: [id('prep')],
          hold: 'OnHold',
          effectiveDueDate: Option.some(at('2026-12-14T09:00')),
        }),
      ],
    })
    expect(show(result.get(id('prep')))).toMatchObject({
      block: '2026-12-14T08:00–08:30',
    })
    expect(result.get(id('held'))).toMatchObject({ reason: { _tag: 'OnHold' } })
  })

  it.each([5, 10])(
    'inherits an unreadable task’s deadline without subtracting the %i-minute default',
    (defaultMinutes) => {
      const result = run({
        now: at('2026-12-14T21:30'),
        defaultMinutes,
        actions: [
          action('earlier', {
            minutes: 60,
            effectiveDueDate: Option.some(at('2026-12-14T20:50')),
          }),
          action('unrelated', { minutes: 60 }),
          action('prep', { minutes: 60 }),
          action('submit', {
            estimatedMinutes: { _tag: 'Unreadable' },
            predecessorIds: [id('prep')],
            effectiveDueDate: Option.some(at('2026-12-14T20:55')),
          }),
        ],
      })
      expect(show(result.get(id('earlier')))).toMatchObject({
        block: '2026-12-14T21:30–22:30',
      })
      expect(show(result.get(id('prep')))).toMatchObject({
        block: '2026-12-15T06:00–07:00',
      })
      expect(result.get(id('submit'))).toMatchObject({
        reason: { _tag: 'UnreadableEstimate' },
      })
    }
  )

  it('inherits an active task’s deadline without moving the active block', () => {
    const block = span('2026-12-14T07:55', '2026-12-14T08:05')
    const result = run({
      now: MONDAY_8AM,
      savedBlocks: new Map([[id('active'), block]]),
      actions: [
        action('unrelated', { minutes: 90 }),
        action('prep', { minutes: 15 }),
        action('active', {
          minutes: 10,
          predecessorIds: [id('prep')],
          effectiveDueDate: Option.some(at('2026-12-14T08:30')),
        }),
      ],
    })
    expect(result.get(id('active'))).toStrictEqual({
      _tag: 'Active',
      block,
      conflicts: ['predecessorOpen'],
    })
    expect(show(result.get(id('prep')))).toMatchObject({
      block: '2026-12-14T08:05–08:20',
    })
  })

  it('overdue work takes the earliest legal time and moves flexible blocks aside', () => {
    const result = run({
      now: MONDAY_8AM,
      busy: [
        span('2026-12-14T08:00', '2026-12-14T08:30'),
        span('2026-12-14T09:00', '2026-12-14T23:00'),
      ],
      savedBlocks: new Map([
        [id('flexible'), span('2026-12-14T08:30', '2026-12-14T09:00')],
      ]),
      actions: [
        action('flexible', { minutes: 30 }),
        action('overdue', {
          minutes: 30,
          effectiveDueDate: Option.some(at('2026-12-12T17:00')),
        }),
      ],
    })
    expect(show(result.get(id('overdue')))).toStrictEqual({
      _tag: 'Scheduled',
      block: '2026-12-14T08:30–09:00',
    })
    expect(show(result.get(id('flexible')))).toStrictEqual({
      _tag: 'Scheduled',
      block: '2026-12-15T06:00–06:30',
    })
  })

  it('an overdue task leaves a later block for the earliest legal time', () => {
    const result = run({
      now: MONDAY_8AM,
      savedBlocks: new Map([
        [id('late'), span('2026-12-14T15:00', '2026-12-14T15:30')],
      ]),
      actions: [
        action('late', {
          minutes: 30,
          effectiveDueDate: Option.some(at('2026-12-12T17:00')),
        }),
      ],
    })
    expect(show(result.get(id('late')))).toStrictEqual({
      _tag: 'Scheduled',
      block: '2026-12-14T08:00–08:30',
    })
  })

  it('a saved block that would miss its deadline moves when an on-time slot exists', () => {
    const result = run({
      now: MONDAY_8AM,
      savedBlocks: new Map([
        [id('a'), span('2026-12-14T15:00', '2026-12-14T15:30')],
      ]),
      actions: [
        action('a', {
          minutes: 30,
          effectiveDueDate: Option.some(at('2026-12-14T12:00')),
        }),
      ],
    })
    expect(show(result.get(id('a')))).toStrictEqual({
      _tag: 'Scheduled',
      block: '2026-12-14T08:00–08:30',
    })
  })

  it.each([
    ['17:00', '17:00–17:10', '17:10–17:15'],
    ['18:10', '18:00–18:10', '17:00–17:05'],
  ])(
    'minimizes lateness but keeps on-time evening bookings (due %s)',
    (due, feed, clean) => {
      const result = run({
        now: MONDAY_8AM,
        actions: [
          action('clean', { scheduleIds: ['evening'], minutes: 5 }),
          action('feed', {
            scheduleIds: ['evening'],
            minutes: 10,
            effectiveDeferDate: Option.some(at('2026-12-14T16:45')),
            effectiveDueDate: Option.some(at(`2026-12-14T${due}`)),
          }),
        ],
        savedBlocks: new Map([
          [id('clean'), span('2026-12-14T17:00', '2026-12-14T17:05')],
          [id('feed'), span('2026-12-14T18:00', '2026-12-14T18:10')],
        ]),
      })
      expect(show(result.get(id('feed')))).toStrictEqual({
        _tag: 'Scheduled',
        block: `2026-12-14T${feed}`,
      })
      expect(show(result.get(id('clean')))).toStrictEqual({
        _tag: 'Scheduled',
        block: `2026-12-14T${clean}`,
      })
    }
  )
})

describe('changing the plan', () => {
  it('running again with the same facts changes nothing, even with a new task', () => {
    const actions = [action('a', { minutes: 20 }), action('b', { minutes: 15 })]
    const first = run({ now: MONDAY_8AM, actions })
    const savedBlocks = new Map(
      [...first].flatMap(([k, p]) =>
        p._tag === 'Scheduled' ? [[k, p.block] as const] : []
      )
    )
    const second = run({
      now: at('2026-12-14T07:55'),
      actions: [action('new', { minutes: 10 }), ...actions],
      savedBlocks,
    })
    expect(second.get(id('a'))).toStrictEqual(first.get(id('a')))
    expect(second.get(id('b'))).toStrictEqual(first.get(id('b')))
    expect(show(second.get(id('new')))).toStrictEqual({
      _tag: 'Scheduled',
      block: '2026-12-14T08:35–08:45',
    })
  })

  it('a saved block that now overlaps a new commitment moves', () => {
    const result = run({
      now: MONDAY_8AM,
      busy: [span('2026-12-14T09:00', '2026-12-14T10:00')],
      savedBlocks: new Map([
        [id('a'), span('2026-12-14T09:00', '2026-12-14T09:30')],
      ]),
      actions: [action('a', { minutes: 30 })],
    })
    expect(show(result.get(id('a')))).toStrictEqual({
      _tag: 'Scheduled',
      block: '2026-12-14T08:00–08:30',
    })
  })

  // PRD example: a 10:00–10:30 block is in progress at 10:15 and its estimate grows to 40.
  it('leaves the active block alone and reports the conflict', () => {
    const result = run({
      now: at('2026-12-14T10:15'),
      savedBlocks: new Map([
        [id('a'), span('2026-12-14T10:00', '2026-12-14T10:30')],
      ]),
      actions: [action('a', { minutes: 40 })],
    })
    expect(show(result.get(id('a')))).toStrictEqual({
      _tag: 'Active',
      block: '2026-12-14T10:00–10:30',
      conflicts: ['estimateChanged'],
    })
  })

  it('reschedules a task still open after its block ends', () => {
    const result = run({
      now: at('2026-12-14T10:30'),
      savedBlocks: new Map([
        [id('a'), span('2026-12-14T10:00', '2026-12-14T10:30')],
      ]),
      actions: [action('a', { minutes: 40 })],
    })
    expect(show(result.get(id('a')))).toStrictEqual({
      _tag: 'Scheduled',
      block: '2026-12-14T10:30–11:10',
    })
  })
})

describe('work that cannot be placed', () => {
  it('explains each reason and passes it to dependents', () => {
    const result = run({
      now: MONDAY_8AM,
      actions: [
        action('held', {
          hold: 'OnHold',
        }),
        action('after-held', { predecessorIds: [id('held')] }),
        action('mystery', {
          hold: 'BlockedUnexplained',
        }),
        action('garbled', { estimatedMinutes: { _tag: 'Unreadable' } }),
        action('self', { predecessorIds: [id('self')] }),
        action('x', { predecessorIds: [id('y')] }),
        action('y', { predecessorIds: [id('x')] }),
      ],
    })
    expect(
      Object.fromEntries(
        [...result].map(([k, p]) => [
          k,
          p._tag === 'Unplaceable' ? p.reason : p,
        ])
      )
    ).toStrictEqual({
      held: { _tag: 'OnHold' },
      'after-held': { _tag: 'WaitsOn', id: id('held') },
      mystery: { _tag: 'BlockedUnexplained' },
      garbled: { _tag: 'UnreadableEstimate' },
      self: { _tag: 'Cycle' },
      x: { _tag: 'Cycle' },
      y: { _tag: 'Cycle' },
    })
  })

  it('accounts for every action', () => {
    const actions = [
      action('a'),
      action('b', { hold: 'OnHold' }),
      action('c', { effectiveDeferDate: Option.some(at('2027-06-01T09:00')) }),
    ]
    expect(run({ now: MONDAY_8AM, actions }).size).toBe(actions.length)
  })
})

describe('action groups', () => {
  it('only order their children; work after the group waits for the last child', () => {
    const result = run({
      now: MONDAY_8AM,
      actions: [
        action('group', {
          kind: 'actionGroup',
          predecessorIds: [id('child-2')],
        }),
        action('child-1', { minutes: 10 }),
        action('child-2', { minutes: 10, predecessorIds: [id('child-1')] }),
        action('after', { minutes: 10, predecessorIds: [id('group')] }),
      ],
    })
    expect(result.get(id('group'))).toStrictEqual({
      _tag: 'Group',
      finish: at('2026-12-14T08:20'),
    })
    expect(show(result.get(id('child-2')))).toStrictEqual({
      _tag: 'Scheduled',
      block: '2026-12-14T08:10–08:20',
    })
    expect(show(result.get(id('after')))).toStrictEqual({
      _tag: 'Scheduled',
      block: '2026-12-14T08:20–08:30',
    })
  })
})

describe('planning after an early finish', () => {
  const now = at('2026-12-14T08:02:20')
  const next = action('next', { minutes: 10 })
  const booking = span('2026-12-14T08:30', '2026-12-14T08:40')
  const later = span('2026-12-14T08:40', '2026-12-14T08:45')
  const input = planInput({
    now,
    actions: [action('later'), action('new'), next],
    releasedUntil: booking.start,
    savedBlocks: new Map([
      [id('later'), later],
      [next.id, booking],
    ]),
  })

  it('uses previous order to break ties without keeping the old start times', () => {
    const result = plan(input)
    expect(result.get(next.id)).toMatchObject({
      block: span('2026-12-14T08:02:20', '2026-12-14T08:12:20'),
    })
    expect(result.get(id('later'))).toMatchObject({
      block: span('2026-12-14T08:15', '2026-12-14T08:20'),
    })
  })

  it('chooses a more urgent task even when both orders would meet its deadline', () => {
    const urgent = action('urgent', {
      effectiveDueDate: Option.some(at('2026-12-14T09:00')),
    })
    const result = plan({ ...input, actions: [next, urgent] })
    expect(result.get(urgent.id)).toMatchObject({ block: { start: now } })
    expect(result.get(next.id)).toMatchObject({
      block: span('2026-12-14T08:10', '2026-12-14T08:20'),
    })
  })

  it('finds a short task that fits before a meeting when the next row is too long', () => {
    const result = plan({
      ...input,
      busy: [span('2026-12-14T08:08', '2026-12-14T08:22')],
    })
    expect(result.get(id('later'))).toMatchObject({ block: { start: now } })
    expect(result.get(next.id)).toMatchObject({
      block: span('2026-12-14T08:25', '2026-12-14T08:35'),
    })
  })

  it('uses the opening for a prerequisite and respects defer and evening restrictions', () => {
    const result = plan({
      ...input,
      actions: [
        action('later', { effectiveDeferDate: Option.some(booking.start) }),
        action('evening', { scheduleIds: ['evening'] }),
        {
          ...next,
          predecessorIds: [id('prep')],
          effectiveDueDate: Option.some(booking.start),
        },
        action('prep'),
      ],
    })
    expect(result.get(id('prep'))).toMatchObject({ block: { start: now } })
    expect(result.get(next.id)).toMatchObject({
      block: { start: at('2026-12-14T08:10') },
    })
    expect(result.get(id('later'))).toMatchObject({
      block: { start: booking.start },
    })
    expect(result.get(id('evening'))).toMatchObject({
      block: { start: at('2026-12-14T17:00') },
    })
  })

  it('ignores the opening after its original end', () => {
    const result = plan({ ...input, releasedUntil: now })
    expect(result.get(next.id)).toMatchObject({ block: booking })
    expect(result.get(id('later'))).toMatchObject({ block: later })
  })
})

describe('saved reservations', () => {
  const slot = span('2026-12-14T08:30', '2026-12-14T09:30')
  const tomorrow = Option.some(at('2026-12-15T06:00'))

  it('recomputes saved work beyond tomorrow', () => {
    const result = run({
      now: MONDAY_8AM,
      actions: [action('later')],
      savedBlocks: new Map([
        [id('later'), span('2026-12-17T09:00', '2026-12-17T09:05')],
      ]),
    })
    expect(show(result.get(id('later')))).toMatchObject({
      block: '2026-12-14T08:00–08:05',
    })
  })

  it.each([
    [
      'deferred',
      action('saved', { minutes: 60, effectiveDeferDate: tomorrow }),
    ],
    ['on hold', action('saved', { minutes: 60, predecessorIds: [id('held')] })],
    [
      'too early for its predecessor',
      action('saved', { minutes: 60, predecessorIds: [id('prep')] }),
    ],
    ['evening', action('saved', { minutes: 60, scheduleIds: ['evening'] })],
    ['busy', action('saved', { minutes: 60 })],
  ] as const)(
    'releases a reservation that is %s before placing other work',
    (why, saved) => {
      const result = run({
        now: MONDAY_8AM,
        actions: [
          action('new', { minutes: 60 }),
          saved,
          action('held', {
            hold: 'OnHold',
          }),
          action('prep', { minutes: 45 }),
        ],
        savedBlocks: new Map([[id('saved'), slot]]),
        busy:
          why === 'busy' ? [span('2026-12-14T09:00', '2026-12-14T10:00')] : [],
      })
      expect(show(result.get(id('new')))).toMatchObject({
        block: '2026-12-14T08:00–09:00',
      })
    }
  )

  it('reconsiders earlier work when two prerequisites cannot share the same hour', () => {
    const result = run({
      now: MONDAY_8AM,
      actions: [
        action('first', { minutes: 90 }),
        action('a', { minutes: 60 }),
        action('b', { minutes: 60 }),
        action('dependent', {
          minutes: 30,
          predecessorIds: [id('a'), id('b')],
        }),
      ],
      savedBlocks: new Map([
        [id('dependent'), span('2026-12-14T09:00', '2026-12-14T09:30')],
      ]),
    })
    expect(show(result.get(id('first')))).toMatchObject({
      block: '2026-12-14T08:00–09:30',
    })
    expect(show(result.get(id('dependent')))).toMatchObject({
      block: '2026-12-14T11:30–12:00',
    })
  })

  it('releases a saved block when its prerequisites need the same opening', () => {
    const result = run({
      now: MONDAY_8AM,
      actions: [
        action('a', { minutes: 60 }),
        action('c', { minutes: 90 }),
        action('b', { minutes: 30, predecessorIds: [id('a'), id('c')] }),
      ],
      savedBlocks: new Map([
        [id('b'), span('2026-12-14T09:30', '2026-12-14T10:00')],
      ]),
      busy: [span('2026-12-14T11:00', '2026-12-21T00:00')],
    })
    expect(
      ['a', 'c', 'b'].map((key) => show(result.get(id(key))))
    ).toStrictEqual([
      { _tag: 'Scheduled', block: '2026-12-14T08:00–09:00' },
      { _tag: 'Scheduled', block: '2026-12-14T09:00–10:30' },
      { _tag: 'Scheduled', block: '2026-12-14T10:30–11:00' },
    ])
  })

  it('keeps unrelated reservations while making room for a prerequisite through a group', () => {
    const result = run({
      now: MONDAY_8AM,
      actions: [
        action('prep', { minutes: 60 }),
        action('group', { kind: 'actionGroup', predecessorIds: [id('prep')] }),
        action('dependent', { minutes: 30, predecessorIds: [id('group')] }),
        action('other', { minutes: 30 }),
      ],
      savedBlocks: new Map([
        [id('other'), span('2026-12-14T08:30', '2026-12-14T09:00')],
        [id('dependent'), span('2026-12-14T09:00', '2026-12-14T09:30')],
      ]),
    })
    expect(show(result.get(id('other')))).toMatchObject({
      block: '2026-12-14T08:30–09:00',
    })
    expect(show(result.get(id('prep')))).toMatchObject({
      block: '2026-12-14T09:00–10:00',
    })
    expect(show(result.get(id('dependent')))).toMatchObject({
      block: '2026-12-14T10:00–10:30',
    })
  })

  it.each([true, false])(
    'releases a dependent hold when its saved prerequisite runs later (prep first: %s)',
    (prepFirst) => {
      const prep = action('prep', { minutes: 60 })
      const other = action('other', { minutes: 90 })
      const result = run({
        now: MONDAY_8AM,
        actions: [
          ...(prepFirst ? [prep, other] : [other, prep]),
          action('dependent', { minutes: 30, predecessorIds: [id('prep')] }),
        ],
        savedBlocks: new Map([
          [id('prep'), span('2026-12-14T10:00', '2026-12-14T11:00')],
          [id('dependent'), span('2026-12-14T09:00', '2026-12-14T09:30')],
        ]),
      })
      expect(show(result.get(id('other')))).toMatchObject({
        block: '2026-12-14T08:00–09:30',
      })
      expect(show(result.get(id('dependent')))).toMatchObject({
        block: '2026-12-14T11:00–11:30',
      })
    }
  )

  it.each([true, false])(
    'protects a valid booking after a discarded hold delayed its prerequisite (invalid first: %s)',
    (invalidFirst) => {
      const invalid = action('invalid', {
        minutes: 30,
        predecessorIds: [id('late')],
      })
      const valid = action('valid', {
        minutes: 30,
        predecessorIds: [id('prep')],
      })
      const saved = span('2026-12-14T09:00', '2026-12-14T09:30')
      const result = run({
        now: MONDAY_8AM,
        actions: [
          action('late', { minutes: 30 }),
          action('prep', { minutes: 60 }),
          action('flex', { minutes: 30 }),
          ...(invalidFirst ? [invalid, valid] : [valid, invalid]),
        ],
        savedBlocks: new Map([
          [id('valid'), saved],
          [id('late'), span('2026-12-14T11:00', '2026-12-14T11:30')],
          [id('invalid'), span('2026-12-14T08:30', '2026-12-14T09:00')],
        ]),
      })
      expect(show(result.get(id('invalid')))).toMatchObject({
        block: '2026-12-14T11:30–12:00',
      })
      expect(show(result.get(id('prep')))).toMatchObject({
        block: '2026-12-14T08:00–09:00',
      })
      expect(result.get(id('valid'))).toStrictEqual({
        _tag: 'Scheduled',
        block: saved,
      })
      expect(show(result.get(id('flex')))).toMatchObject({
        block: '2026-12-14T09:30–10:00',
      })
    }
  )

  it.each([true, false])(
    'restores a chain of saved bookings after releasing an invalid one (dependents first: %s)',
    (dependentsFirst) => {
      const chain = [
        action('a', { minutes: 30, predecessorIds: [id('prep')] }),
        action('b', { minutes: 30, predecessorIds: [id('a')] }),
        action('c', { minutes: 30, predecessorIds: [id('b')] }),
      ]
      const result = run({
        now: MONDAY_8AM,
        actions: [
          action('late', { minutes: 30 }),
          action('prep', { minutes: 60 }),
          ...['one', 'two', 'three'].map((name) =>
            action(name, { minutes: 30 })
          ),
          ...(dependentsFirst ? chain.toReversed() : chain),
          action('invalid', { minutes: 30, predecessorIds: [id('late')] }),
        ],
        savedBlocks: new Map([
          [id('late'), span('2026-12-14T12:00', '2026-12-14T12:30')],
          [id('invalid'), span('2026-12-14T08:30', '2026-12-14T09:00')],
          [id('a'), span('2026-12-14T09:00', '2026-12-14T09:30')],
          [id('b'), span('2026-12-14T09:30', '2026-12-14T10:00')],
          [id('c'), span('2026-12-14T10:00', '2026-12-14T10:30')],
        ]),
      })
      expect(chain.map((a) => show(result.get(a.id)))).toStrictEqual([
        { _tag: 'Scheduled', block: '2026-12-14T09:00–09:30' },
        { _tag: 'Scheduled', block: '2026-12-14T09:30–10:00' },
        { _tag: 'Scheduled', block: '2026-12-14T10:00–10:30' },
      ])
      expect(show(result.get(id('one')))).toMatchObject({
        block: '2026-12-14T10:30–11:00',
      })
    }
  )

  it('keeps an earlier booking when a discarded later hold made a deadline displace it', () => {
    const saved = span('2026-12-14T08:30', '2026-12-14T09:00')
    const result = run({
      now: MONDAY_8AM,
      busy: [span('2026-12-14T08:00', '2026-12-14T08:30')],
      actions: [
        action('urgent', {
          minutes: 30,
          effectiveDueDate: Option.some(at('2026-12-14T09:30')),
        }),
        action('held', {
          hold: 'OnHold',
        }),
        action('valid', { minutes: 30 }),
        action('invalid', { minutes: 30, predecessorIds: [id('held')] }),
      ],
      savedBlocks: new Map([
        [id('valid'), saved],
        [id('invalid'), span('2026-12-14T09:00', '2026-12-14T09:30')],
      ]),
    })
    expect(result.get(id('valid'))).toStrictEqual({
      _tag: 'Scheduled',
      block: saved,
    })
    expect(show(result.get(id('urgent')))).toMatchObject({
      block: '2026-12-14T09:00–09:30',
    })
  })

  it('keeps a dependent booking when both prerequisites fit before it', () => {
    const saved = span('2026-12-14T10:00', '2026-12-14T10:30')
    const result = run({
      now: MONDAY_8AM,
      actions: [
        action('a', { minutes: 30 }),
        action('b', { minutes: 30 }),
        action('other', { minutes: 90 }),
        action('dependent', {
          minutes: 30,
          predecessorIds: [id('a'), id('b')],
        }),
      ],
      savedBlocks: new Map([[id('dependent'), saved]]),
    })
    expect(result.get(id('dependent'))).toStrictEqual({
      _tag: 'Scheduled',
      block: saved,
    })
    expect(show(result.get(id('other')))).toMatchObject({
      block: '2026-12-14T10:30–12:00',
    })
  })

  it('leaves a valid reservation in place even when flexible work runs out of alternatives', () => {
    const result = run({
      now: MONDAY_8AM,
      actions: [
        action('new', { minutes: 60 }),
        action('saved', { minutes: 60 }),
      ],
      savedBlocks: new Map([[id('saved'), slot]]),
      busy: [span('2026-12-14T09:30', '2026-12-21T00:00')],
    })
    expect(result.get(id('saved'))).toStrictEqual({
      _tag: 'Scheduled',
      block: slot,
    })
    expect(result.get(id('new'))).toMatchObject({ reason: { _tag: 'NoSlot' } })
  })
})

describe('blocked dependencies', () => {
  it('uses an active block to break a dependency cycle without inheriting cyclic deadlines', () => {
    const result = run({
      now: MONDAY_8AM,
      actions: [
        action('other'),
        action('prep', { predecessorIds: [id('active')] }),
        action('active', {
          predecessorIds: [id('prep')],
          effectiveDueDate: Option.some(at('2026-12-14T08:10')),
        }),
      ],
      savedBlocks: new Map([
        [id('active'), span('2026-12-14T08:00', '2026-12-14T08:05')],
      ]),
    })
    expect(result.get(id('active'))).toMatchObject({
      _tag: 'Active',
      conflicts: ['predecessorOpen'],
    })
    expect(show(result.get(id('prep')))).toMatchObject({
      block: '2026-12-14T08:10–08:15',
    })
  })

  it('separates cycles from their dependents and drops both reservations and impossible deadlines', () => {
    const x = action('x', {
      predecessorIds: [id('y')],
      effectiveDueDate: Option.some(at('2026-12-14T08:15')),
    })
    const y = action('y', { predecessorIds: [id('x'), id('prep')] })
    for (const cycle of [
      [x, y],
      [y, x],
    ]) {
      const result = run({
        now: MONDAY_8AM,
        actions: [
          action('new', { minutes: 30 }),
          ...cycle,
          action('prep'),
          action('after', { predecessorIds: [id('x')] }),
        ],
        savedBlocks: new Map([
          [id('x'), span('2026-12-14T08:05', '2026-12-14T08:10')],
          [id('after'), span('2026-12-14T08:15', '2026-12-14T08:20')],
        ]),
      })
      expect(result.get(id('x'))).toMatchObject({ reason: { _tag: 'Cycle' } })
      expect(result.get(id('after'))).toMatchObject({
        reason: { _tag: 'WaitsOn', id: id('x') },
      })
      expect(show(result.get(id('new')))).toMatchObject({
        block: '2026-12-14T08:00–08:30',
      })
    }
  })

  it('uses the latest release across groups, predecessors and the task itself, unless blocked indefinitely', () => {
    const early = at('2027-01-01T08:00')
    const late = at('2027-01-02T08:00')
    const latest = at('2027-01-03T08:00')
    const result = run({
      now: MONDAY_8AM,
      actions: [
        action('first', { effectiveDeferDate: Option.some(early) }),
        action('group', {
          kind: 'actionGroup',
          effectiveDeferDate: Option.some(late),
        }),
        action('held', {
          hold: 'OnHold',
        }),
        action('later', { predecessorIds: [id('first'), id('group')] }),
        action('last', {
          predecessorIds: [id('later')],
          effectiveDeferDate: Option.some(latest),
        }),
        action('blocked', { predecessorIds: [id('first'), id('held')] }),
      ],
    })
    expect(result.get(id('group'))).toStrictEqual({
      _tag: 'Waiting',
      until: late,
    })
    expect(result.get(id('later'))).toStrictEqual({
      _tag: 'Waiting',
      until: late,
    })
    expect(result.get(id('last'))).toStrictEqual({
      _tag: 'Waiting',
      until: latest,
    })
    expect(result.get(id('blocked'))).toMatchObject({
      reason: { _tag: 'WaitsOn', id: id('held') },
    })
  })
})
