import { Effect, Option } from 'effect'

import { agenda } from './agenda.ts'
import type { Agenda } from './agenda.ts'
import type { ActionId } from './domain/omnifocus.ts'
import type { Interval } from './domain/time.ts'
import { readPlan } from './read-plan.ts'
import { PlanStore } from './services/plan-store.ts'

/** What a plan committed to: the block in progress and those for today and tomorrow. */
export const savedBlocksOf = (
  saved: Option.Option<Agenda>
): ReadonlyMap<ActionId, Interval> =>
  new Map(
    Option.match(saved, {
      onNone: () => [],
      onSome: ({ blocks }) =>
        blocks
          .filter((b) => b.placement !== 'Later')
          .map((b) => [b.id, { start: b.start, end: b.end }] as const),
    })
  )

/** Plans against the saved plan so its blocks hold still, then saves the new one. */
export const replan = Effect.gen(function* replan() {
  const store = yield* PlanStore
  const read = yield* readPlan(savedBlocksOf(yield* store.load))
  const view = agenda(read)
  yield* store.save(view)
  return { read, view }
}).pipe(Effect.withSpan('replan'))
