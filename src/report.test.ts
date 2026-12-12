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
import { plan } from '#domain/plan.ts'
import type { PlanInput } from '#domain/plan.ts'
import { assess } from '#domain/pressure.ts'
import { report } from '#report.ts'

const run = (
  input: Partial<PlanInput> & Pick<PlanInput, 'now' | 'actions'>
) => {
  const full = planInput(input)
  const placements = plan(full)
  return report({
    actions: full.actions,
    placements,
    pressure: assess(full, placements),
    defaultMinutes: full.defaultMinutes,
  }).split('\n')
}

describe(report, () => {
  it('leads with ROOM and the free time left today', () => {
    const lines = run({
      now: MONDAY_8AM,
      actions: [action('Write', { minutes: 30 })],
    })
    expect(lines[0]).toBe(
      'ROOM: The work fits. Daytime on Mon, Dec 14 has 14h 30m free, the longest opening 14h 30m.'
    )
  })

  it('leads with SLIPPING and names the task, its due time, and its planned finish', () => {
    const lines = run({
      now: at('2026-12-14T12:00'),
      evening: new Set([id('Read')]),
      busy: [span('2026-12-14T18:00', '2026-12-14T22:40')],
      actions: [
        action('Read', {
          minutes: 30,
          effectiveDueDate: Option.some(at('2026-12-14T23:00')),
        }),
      ],
    })
    expect(lines.join('\n')).toContain(
      'no additional deadlines would be missed'
    )
    expect(lines[0]).toBe(
      'SLIPPING: 1 upcoming deadline missed. "Read": due Mon 23:00, planned to finish Tue 18:30.'
    )
  })

  it('explains a full window with no scheduled work', () => {
    const lines = run({
      now: MONDAY_8AM,
      actions: [action('Read')],
      busy: [span('2026-12-14T08:00', '2026-12-21T00:00')],
    })
    expect(lines[0]).toBe('TIGHT: 1 task found no opening this week.')
  })

  it('lists scheduled blocks in time order and marks default lengths', () => {
    const lines = run({
      now: MONDAY_8AM,
      actions: [action('Second', { minutes: 20 }), action('First')],
    })
    const start = lines.indexOf('Scheduled today and tomorrow')
    expect(lines.slice(start + 1, start + 3)).toStrictEqual([
      '  Mon 08:00–08:20  Second',
      '  Mon 08:20–08:25  First (no estimate)',
    ])
  })

  it('says why a task cannot be placed, naming what it waits on', () => {
    const lines = run({
      now: MONDAY_8AM,
      actions: [
        action('Paused', {
          availability: { blocked: true, reasons: ['onHold'] },
        }),
        action('Next', { predecessorIds: [id('Paused')] }),
      ],
    })
    expect(lines).toContain('  "Paused": on hold')
    expect(lines).toContain('  "Next": waits on "Paused"')
  })

  it('notes overdue work in the headline and dates it in full', () => {
    const lines = run({
      now: MONDAY_8AM,
      actions: [
        action('Renew', {
          minutes: 10,
          effectiveDueDate: Option.some(at('2026-11-07T17:00')),
        }),
      ],
    })
    expect(lines[0]).toMatch(/^ROOM: .* 1 task already overdue\.$/u)
    expect(lines).toContain(
      '  "Renew": was due Nov 7 17:00, scheduled Mon 08:00–08:10'
    )
  })
})
