import { Option } from 'effect'
import { describe, expect, it } from 'vitest'

import { action, at, id, planInput, span } from '#domain/fixtures.ts'
import { plan } from '#domain/plan.ts'
import { assess } from '#domain/pressure.ts'
import { report } from '#report.ts'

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

  it('keeps an unfinished past row ahead of a future row on a tie', () => {
    const past = action('past')
    const result = plan({
      ...input,
      actions: [next, past],
      savedBlocks: new Map([
        ...input.savedBlocks,
        [past.id, span('2026-12-14T07:45', '2026-12-14T07:50')],
      ]),
    })
    expect(result.get(past.id)).toMatchObject({ block: { start: now } })
  })

  it('identifies the immediate start in the planner and terminal report', () => {
    const placements = plan(input)
    const text = report({
      ...input,
      placements,
      pressure: assess(input, placements),
    })
    expect(placements.get(next.id)).toMatchObject({
      _tag: 'Active',
      block: { start: now },
    })
    expect(text).toContain('In progress\n  Mon 08:02–08:12  next')
  })

  it('counts an immediate start in the longer-estimate scenario', () => {
    const result = assess({ ...input, actions: [action('short')] })
    expect(result.scenario.unestimated).toBe(1)
  })

  it('ignores the opening after its original end', () => {
    const result = plan({ ...input, releasedUntil: now })
    expect(result.get(next.id)).toMatchObject({ block: booking })
    expect(result.get(id('later'))).toMatchObject({ block: later })
  })
})
