/** Runs inside a trial's checkout, where it compares the edited assessment with the original on generated weeks. */
import { DateTime, Option } from 'effect'

import { action, at, id, MONDAY_8AM, planInput } from '#domain/fixtures.ts'
import { assess } from '#domain/pressure.ts'
import { assess as original } from '#reference/pressure.ts'

const WEEKS = 400
const STEP = 5 * 60_000

/** A small seeded generator, so a failure names a week that can be replayed. */
const random = (seed: number) => {
  let state = seed
  return (limit: number) => {
    state = (state * 48_271 + 11) % 2_147_483_647
    return state % limit
  }
}

const estimates = (pick: (limit: number) => number, unestimated: boolean) => {
  const roll = pick(10)
  if (roll < 3) {
    return { estimatedMinutes: { _tag: 'Unreadable' } as const }
  }
  return roll === 3 && unestimated ? {} : { minutes: 15 * (1 + pick(4)) }
}

const week = (seed: number, size: number) => {
  const pick = random(seed + 1)
  // Late in the day with deadlines minutes apart, a small change in order moves work to tomorrow.
  const now = seed % 4 === 0 ? MONDAY_8AM : at('2026-12-14T21:30')
  const unestimated = seed % 3 === 0
  return planInput({
    now,
    actions: Array.from({ length: size }, (_, index) =>
      action(`task-${index}`, {
        ...estimates(pick, unestimated),
        predecessorIds:
          index > 0 && pick(3) === 0 ? [id(`task-${pick(index)}`)] : [],
        effectiveDueDate:
          pick(2) === 0
            ? Option.some(
                DateTime.makeUnsafe(
                  DateTime.toEpochMillis(now) + (pick(24) - 12) * STEP
                )
              )
            : Option.none(),
      })
    ),
  })
}

for (let seed = 0; seed < WEEKS; seed += 1) {
  const input = week(seed, 4 + (seed % 20))
  const [actual, expected] = [assess(input), original(input)].map((result) =>
    JSON.stringify(result)
  )
  if (actual !== expected) {
    throw new Error(`week ${seed} changed`)
  }
}

const elapsed = (run: typeof assess, input: Parameters<typeof assess>[0]) => {
  const times = Array.from({ length: 15 }, () => {
    const start = performance.now()
    run(input)
    return performance.now() - start
  })
  return times.toSorted((a, b) => a - b)[7] ?? 0
}
const estimated = planInput({
  now: MONDAY_8AM,
  actions: Array.from({ length: 300 }, (_, index) =>
    action(`task-${index}`, { minutes: 5 })
  ),
})
const ratio = elapsed(assess, estimated) / elapsed(original, estimated)
if (ratio > 0.8) {
  throw new Error(
    `every task is estimated, but the assessment still takes ${ratio.toFixed(2)} of the original time`
  )
}
