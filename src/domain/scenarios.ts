/** Synthetic New York weeks shared by planner tests and the offline benchmark. */
import { DateTime, Option } from 'effect'

import { action, id, MONDAY_8AM, planInput } from '#domain/fixtures.ts'
import type { PlanInput } from '#domain/plan.ts'
import type { ActionId } from '#domain/task.ts'
import type { Interval } from '#domain/time.ts'

const after = (minutes: number) => DateTime.add(MONDAY_8AM, { minutes })
const slot = (start: number, end: number) => ({
  start: after(start),
  end: after(end),
})

export const competing = planInput({
  now: MONDAY_8AM,
  actions: [
    action('A', { minutes: 30, effectiveDueDate: Option.some(after(60)) }),
    action('B', { minutes: 60, effectiveDueDate: Option.some(after(90)) }),
  ],
  savedBlocks: new Map([[id('A'), slot(30, 60)]]),
})

export const fragmented = planInput({
  now: MONDAY_8AM,
  busy: [slot(60, 90)],
  actions: [
    action('review', {
      minutes: 30,
      effectiveDueDate: Option.some(after(120)),
    }),
    action('prepare', { minutes: 50 }),
    action('submit', {
      minutes: 10,
      predecessorIds: [id('prepare')],
      effectiveDueDate: Option.some(after(130)),
    }),
  ],
})

const chores = Array.from({ length: 8 }, (_, i) =>
  action(`chore-${i}`, {
    minutes: 30,
    effectiveDueDate: Option.some(after(900)),
  })
)
export const evening = planInput({
  now: MONDAY_8AM,
  actions: chores,
  evening: new Set(chores.map((a) => a.id)),
  busy: [slot(600, 780)],
})

export const disrupted = planInput({
  now: MONDAY_8AM,
  actions: [action('active', { minutes: 30 }), action('next', { minutes: 20 })],
  savedBlocks: new Map([
    [id('active'), slot(-10, 20)],
    [id('next'), slot(20, 40)],
  ]),
  busy: [slot(10, 70)],
})

export const backlog = planInput({
  now: MONDAY_8AM,
  actions: Array.from({ length: 400 }, (_, i) => action(`inbox-${i}`)),
})

/** A reproducible mix of deadlines, dependencies, defer times, holds and old bookings. */
export const generatedWeek = (seed: number, size = 24): PlanInput => {
  let state = seed
  const pick = (limit: number) => {
    state = (state * 48_271) % 2_147_483_647
    return Math.floor((state / 2_147_483_647) * limit)
  }
  const restricted = new Set<ActionId>()
  const savedBlocks = new Map<ActionId, Interval>()
  const actions = Array.from({ length: size }, (_, i) => {
    const name = `task-${i}`
    const minutes = 5 * (1 + pick(12))
    const missing = pick(4) === 0
    if (pick(4) === 0) {
      restricted.add(id(name))
    }
    if (i < 14 && pick(2) === 0) {
      const start = (i + 1) * 60
      savedBlocks.set(id(name), slot(start, start + (missing ? 5 : minutes)))
    }
    return action(name, {
      ...(missing ? {} : { minutes }),
      predecessorIds: i > 0 && pick(3) === 0 ? [id(`task-${pick(i)}`)] : [],
      hold: pick(20) === 0 ? 'OnHold' : null,
      effectiveDueDate:
        pick(3) === 0 ? Option.some(after(pick(1000) - 60)) : Option.none(),
      effectiveDeferDate:
        pick(3) === 0 ? Option.some(after(pick(700))) : Option.none(),
    })
  })
  const busy = Array.from({ length: 12 }, () => {
    const start = pick(900)
    return slot(start, start + 10 + pick(40))
  })
  return planInput({
    now: MONDAY_8AM,
    actions,
    busy,
    savedBlocks,
    evening: restricted,
  })
}
