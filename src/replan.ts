import { Effect, Option } from 'effect'

import { agenda } from '#agenda.ts'
import type { SavedPlan } from '#agenda.ts'
import { readPlan } from '#read-plan.ts'
import { PlanStore } from '#services/plan-store.ts'

/** Carry forward only the committed blocks, including the occurrence each one belongs to. */
export const replanFrom = Effect.fn('replanFrom')(function* replanFrom(
  saved: Option.Option<SavedPlan>
) {
  const previous = Option.getOrUndefined(saved)
  const committed = (previous?.blocks ?? []).filter(
    (b) => b.placement !== 'Later'
  )
  const read = yield* readPlan(
    new Map(committed.map((b) => [b.id, b])),
    previous?.releasedUntil
  )
  return { read, view: agenda(read) }
})

/** The CLI starts with the last plan on disk. The server keeps its own current plan. */
export const replan = Effect.gen(function* replan() {
  const store = yield* PlanStore
  const result = yield* replanFrom(yield* store.load)
  yield* store.save(result.view)
  return result
}).pipe(Effect.withSpan('replan'))
