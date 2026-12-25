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

/** How often a run looks at the calendar. Planning once reads it less than planning twice, on any machine. */
const reads = (run: typeof assess) => {
  let count = 0
  const busy = new Proxy(
    [{ start: at('2026-12-14T12:00'), end: at('2026-12-14T13:00') }],
    {
      get: (target, key, receiver) => {
        count += 1
        return Reflect.get(target, key, receiver)
      },
    }
  )
  const actions = Array.from({ length: 20 }, (_, index) =>
    action(`task-${index}`, { minutes: 5 })
  )
  run(planInput({ now: MONDAY_8AM, actions, busy }))
  return count
}
if (reads(assess) >= reads(original)) {
  throw new Error(
    'every task is estimated, but the week is still planned twice'
  )
}
