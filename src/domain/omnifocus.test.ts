import { DateTime, Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'

import { Snapshot } from '#domain/omnifocus.ts'

const decode = Schema.decodeUnknownSync(Snapshot)

const task = (overrides: object = {}) => ({
  id: 'a1',
  name: 'Write report',
  kind: 'action',
  estimatedMinutes: null,
  effectiveDeferDate: '2026-12-11T14:00:00.000Z',
  effectiveDueDate: null,
  predecessorIds: [],
  availability: { blocked: false, reasons: [] },
  ...overrides,
})

describe(Snapshot, () => {
  it.each([
    ['no estimate', null, { _tag: 'Missing' }],
    ['a zero estimate', 0, { _tag: 'Missing' }],
    ['a whole-minute estimate', 25, { _tag: 'Explicit', minutes: 25 }],
    ['a fractional estimate', 2.5, { _tag: 'Unreadable' }],
    ['a negative estimate', -5, { _tag: 'Unreadable' }],
    ['a text estimate', '30m', { _tag: 'Unreadable' }],
  ])(
    'reads %s without failing the snapshot',
    (_, estimatedMinutes, expected) => {
      const [action] = decode({
        tasks: [task({ estimatedMinutes })],
      }).tasks
      expect(action?.estimatedMinutes).toStrictEqual(expected)
    }
  )

  it('reads dates as instants', () => {
    const [action] = decode({ tasks: [task()] }).tasks
    expect(
      action?.effectiveDeferDate.pipe(Option.map(DateTime.formatIso))
    ).toStrictEqual(Option.some('2026-12-11T14:00:00.000Z'))
  })

  it('ignores fields the planner does not use', () => {
    const snapshot = decode({
      tasks: [task({ note: 'x' })],
      generatedAt: 'now',
    })
    expect(snapshot.tasks).toHaveLength(1)
  })

  it.each([
    [
      'an unparseable date',
      { effectiveDueDate: 'soon' },
      'Expected a valid UTC DateTime string',
    ],
    [
      'an unknown kind',
      { kind: 'project' },
      'Expected "action" | "actionGroup"',
    ],
    [
      'an unknown blocking reason',
      { availability: { blocked: true, reasons: ['waiting'] } },
      'Expected "deferred" | "predecessor" | "onHold" | "unknown"',
    ],
  ])('fails the read on %s', (_, overrides, message) => {
    expect(() => decode({ tasks: [task(overrides)] })).toThrow(message)
  })
})
