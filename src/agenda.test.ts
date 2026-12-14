import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'

import { agenda, SavedPlan } from '#agenda.ts'
import { action, at, id, planInput, span } from '#domain/fixtures.ts'
import { plan } from '#domain/plan.ts'
import type { PlanInput } from '#domain/plan.ts'
import { assess } from '#domain/pressure.ts'
import type { ReadPlan } from '#read-plan.ts'

const view = (
  input: Partial<ReadPlan['input']> & Pick<PlanInput, 'now' | 'actions'>
) => {
  const base = planInput(input)
  const full: ReadPlan['input'] = {
    ...base,
    busy: [...base.busy],
    savedBlocks: input.savedBlocks ?? new Map(),
  }
  const placements = plan(full)
  return agenda({
    input: full,
    proofs: new Map(),
    events: [],
    placements,
    pressure: assess(full, placements),
  })
}

const brush = action('Brush', {
  minutes: 5,
  scheduleIds: ['morning', 'evening'],
})

describe(agenda, () => {
  it('lists every schedule conflict, not only the one the headline names', () => {
    const result = view({
      now: at('2026-12-14T08:00'),
      actions: [
        brush,
        action('Floss', { minutes: 5, scheduleIds: ['bedtime', 'morning'] }),
      ],
    })
    expect(result.problems).toStrictEqual([
      {
        id: id('Brush'),
        title: 'Brush',
        reason: 'ScheduleConflict',
        schedules: ['Evening', 'Morning'],
      },
      {
        id: id('Floss'),
        title: 'Floss',
        reason: 'ScheduleConflict',
        schedules: ['Bedtime', 'Morning'],
      },
    ])
  })

  it('keeps a schedule conflict when an unrelated missed deadline takes the headline', () => {
    const result = view({
      now: at('2026-12-14T12:00'),
      busy: [span('2026-12-14T17:00', '2026-12-14T22:40')],
      actions: [
        brush,
        action('Read', {
          scheduleIds: ['evening'],
          minutes: 30,
          effectiveDueDate: Option.some(at('2026-12-14T23:00')),
        }),
      ],
    })
    expect(result.headline).toMatch(
      /^SLIPPING: 1 upcoming deadline missed\. "Read"/u
    )
    expect(result.problems).toStrictEqual([
      {
        id: id('Brush'),
        title: 'Brush',
        reason: 'ScheduleConflict',
        schedules: ['Evening', 'Morning'],
      },
    ])
  })

  it('flags an active block its schedule no longer allows', () => {
    const result = view({
      now: at('2026-12-14T14:00'),
      actions: [action('Shave', { minutes: 15, scheduleIds: ['morning'] })],
      savedBlocks: new Map([
        [
          id('Shave'),
          {
            id: id('Shave'),
            title: 'Shave',
            ...span('2026-12-14T13:55', '2026-12-14T14:10'),
          },
        ],
      ]),
    })
    expect(result.blocks.map((b) => [b.title, b.placement])).toStrictEqual([
      ['Shave', 'Active'],
    ])
    expect(result.problems).toStrictEqual([
      {
        id: id('Shave'),
        title: 'Shave',
        reason: 'OutsideWindow',
        schedules: ['Morning'],
      },
    ])
  })

  it('reads a plan saved before problems were recorded', () => {
    const saved = Schema.decodeSync(Schema.toCodecJson(SavedPlan))({
      now: '2026-12-14T13:00:00.000Z',
      signal: 'ROOM',
      headline: 'ROOM: The work fits.',
      events: [],
      blocks: [],
    })
    expect(saved.problems).toBeUndefined()
  })
})
