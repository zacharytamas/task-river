import { DateTime, Option } from 'effect'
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
import { dayWindow, onStep, plan, planningDays } from '#domain/plan.ts'
import { assess } from '#domain/pressure.ts'
import {
  backlog,
  competing,
  disrupted,
  evening,
  fragmented,
  generatedWeek,
} from '#domain/scenarios.ts'
import { byStart, localDate, window as clockWindow } from '#domain/time.ts'

const ms = DateTime.toEpochMillis
describe('whole-plan deadline repair', () => {
  it('moves one valid booking to save a second deadline and keeps unrelated work still', () => {
    const other = span('2026-12-14T11:00', '2026-12-14T11:30')
    const input = {
      ...competing,
      actions: [...competing.actions, action('other', { minutes: 30 })],
      savedBlocks: new Map(competing.savedBlocks).set(id('other'), other),
    }
    const result = plan(input)
    expect(assess(input, result).signal).toBe('ROOM')
    expect(show(result.get(id('A')))).toMatchObject({
      block: '2026-12-14T08:00–08:30',
    })
    expect(show(result.get(id('B')))).toMatchObject({
      block: '2026-12-14T08:30–09:30',
    })
    expect(result.get(id('other'))).toMatchObject({ block: other })
  })

  it('uses the only uninterrupted hour for a prerequisite and submission before a meeting', () => {
    const result = plan(fragmented)
    expect(assess(fragmented, result).misses).toStrictEqual([])
    expect(show(result.get(id('prepare')))).toMatchObject({
      block: '2026-12-14T08:00–08:50',
    })
    expect(show(result.get(id('review')))).toMatchObject({
      block: '2026-12-14T09:30–10:00',
    })
  })

  it.each([11, 12, 13])(
    'preserves repair attempts with %i impossible schedule combinations',
    (count) => {
      const conflicts = Array.from({ length: count }, (_, i) =>
        action(`conflict-${i}`, {
          scheduleIds: ['morning', 'bedtime'],
          minutes: 5,
          effectiveDueDate: Option.some(at('2026-12-14T08:10')),
        })
      )
      const input = {
        ...fragmented,
        actions: [...conflicts, ...fragmented.actions],
      }
      const placements = plan(input)
      expect(show(placements.get(id('submit')))).toMatchObject({
        block: '2026-12-14T08:50–09:00',
      })
      expect(assess(input, placements).misses.map((m) => m.id)).toStrictEqual(
        conflicts.map((a) => a.id)
      )
    }
  )

  it('reduces unavoidable lateness without hiding the miss', () => {
    const input = {
      ...competing,
      busy: [span('2026-12-14T08:00', '2026-12-14T08:10')],
    }
    const result = plan(input)
    expect(assess(input, result).misses).toStrictEqual([
      {
        _tag: 'Late',
        id: id('B'),
        due: at('2026-12-14T09:30'),
        finish: at('2026-12-14T09:40'),
      },
    ])
  })

  it('recovers an unknown finish when the missed task has no later opening this week', () => {
    const input = {
      ...competing,
      busy: [span('2026-12-14T09:30', '2026-12-21T00:00')],
    }
    const result = plan(input)
    expect(assess(input, result).misses).toStrictEqual([])
    expect(show(result.get(id('B')))).toMatchObject({
      block: '2026-12-14T08:30–09:30',
    })
  })

  it('rebooks unfinished work after a slow start without restarting an active task', () => {
    const active = span('2026-12-14T09:00', '2026-12-14T09:15')
    const input = planInput({
      now: at('2026-12-14T09:05'),
      actions: [
        action('unfinished', {
          minutes: 30,
          effectiveDueDate: Option.some(at('2026-12-14T09:30')),
        }),
        action('active', { minutes: 15 }),
      ],
      savedBlocks: new Map([
        [id('unfinished'), span('2026-12-14T08:30', '2026-12-14T09:00')],
        [id('active'), active],
      ]),
    })
    const result = plan(input)
    expect(result.get(id('active'))).toMatchObject({
      _tag: 'Active',
      block: active,
    })
    expect(show(result.get(id('unfinished')))).toMatchObject({
      block: '2026-12-14T09:15–09:45',
    })
    expect(assess(input, result).signal).toBe('SLIPPING')
  })

  it('retains the booking when neither order can improve the deadlines', () => {
    const input = {
      ...competing,
      busy: [span('2026-12-14T08:00', '2026-12-14T08:30')],
    }
    const result = plan(input)
    expect(result.get(id('A'))).toMatchObject({
      block: competing.savedBlocks.get(id('A')),
    })
    expect(assess(input, result).misses.map((miss) => miss.id)).toStrictEqual([
      'B',
    ])
  })

  it('keeps an overdue block ahead of a competing upcoming deadline', () => {
    const input = planInput({
      now: MONDAY_8AM,
      actions: [
        action('late', {
          minutes: 30,
          effectiveDueDate: Option.some(at('2026-12-14T07:00')),
        }),
        action('due', {
          minutes: 10,
          effectiveDueDate: Option.some(at('2026-12-14T08:10')),
        }),
      ],
    })
    expect(show(plan(input).get(id('late')))).toMatchObject({
      block: '2026-12-14T08:00–08:30',
    })
  })

  it('leaves unavoidable evening misses visible and never borrows daytime', () => {
    const result = plan(evening)
    expect(assess(evening, result).misses).toHaveLength(2)
    for (const placement of result.values()) {
      expect(show(placement)).toMatchObject({ block: /T(?:17|21|22):/u })
    }
  })

  it('protects the active block and moves the next one around a new appointment', () => {
    const result = plan(disrupted)
    expect(result.get(id('active'))).toMatchObject({
      _tag: 'Active',
      block: disrupted.savedBlocks.get(id('active')),
      conflicts: ['overlapsCommitment'],
    })
    expect(show(result.get(id('next')))).toMatchObject({
      block: '2026-12-14T09:10–09:30',
    })
  })

  it('accounts for a large unestimated backlog in both duration scenarios', () => {
    const result = plan(backlog)
    expect(result.size).toBe(400)
    expect(assess(backlog, result).scenario.pushedOut.length).toBeGreaterThan(0)
  })
})

describe('generated weeks', () => {
  const seeds = Array.from({ length: 40 }, (_, i) => i + 1)

  it.each(seeds)('does not add misses on refresh for seed %i', (seed) => {
    const input = generatedWeek(seed)
    const first = plan(input)
    const savedBlocks = new Map(
      [...first].flatMap(([key, placement]) =>
        placement._tag === 'Scheduled' ? [[key, placement.block] as const] : []
      )
    )
    const refreshed = assess({ ...input, savedBlocks })
    expect(refreshed.misses.length).toBeLessThanOrEqual(
      assess(input, first).misses.length
    )
  })

  it.each(seeds)(
    'accounts for every task deterministically for seed %i',
    (seed) => {
      const input = generatedWeek(seed)
      const result = plan(input)
      expect(plan(input)).toStrictEqual(result)
      expect(new Set(result.keys())).toStrictEqual(
        new Set(input.actions.map((a) => a.id))
      )
    }
  )

  it.each(seeds)(
    'keeps tasks within their legal windows for seed %i',
    (seed) => {
      const input = generatedWeek(seed)
      const result = plan(input)
      const days = planningDays(input.now)
      for (const task of input.actions) {
        const placement = result.get(task.id)
        if (!placement || !('block' in placement)) {
          continue
        }
        const { start, end } = placement.block
        const day = localDate(start)
        const window = task.scheduleIds.includes('evening')
          ? clockWindow(day, '17:00', '23:00')
          : dayWindow(day)
        const length =
          task.estimatedMinutes._tag === 'Explicit'
            ? task.estimatedMinutes.minutes
            : input.defaultMinutes
        expect(days).toContain(day)
        expect(ms(start)).toBe(onStep(ms(start)))
        expect(ms(start)).toBeGreaterThanOrEqual(
          Math.max(
            ms(window.start),
            ms(input.now),
            ms(Option.getOrElse(task.effectiveDeferDate, () => input.now))
          )
        )
        expect(ms(end)).toBeLessThanOrEqual(ms(window.end))
        expect(ms(end) - ms(start)).toBe(length * 60_000)
      }
    }
  )

  it.each(seeds)(
    'honors dependencies, holds and busy intervals for seed %i',
    (seed) => {
      const input = generatedWeek(seed)
      const result = plan(input)
      const blocks = []
      for (const task of input.actions) {
        const placement = result.get(task.id)
        if (!placement || !('block' in placement)) {
          continue
        }
        const { start, end } = placement.block
        expect(task.hold).toBeNull()
        expect(
          input.busy.some(
            (event) => ms(start) < ms(event.end) && ms(end) > ms(event.start)
          )
        ).toBeFalsy()
        for (const predecessor of task.predecessorIds) {
          const prior = result.get(predecessor)
          expect(
            prior && 'block' in prior && ms(prior.block.end) <= ms(start)
          ).toBeTruthy()
        }
        blocks.push(placement.block)
      }
      let previous = ms(input.now)
      for (const block of blocks.toSorted(byStart)) {
        expect(ms(block.start)).toBeGreaterThanOrEqual(previous)
        previous = ms(block.end)
      }
    }
  )
})
