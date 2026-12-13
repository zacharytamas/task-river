// Effect's KeyValueStore is still marked unstable.
// @effect-diagnostics unstableApiUsage:off
import { BunFileSystem, BunPath } from '@effect/platform-bun'
import { Context, Effect, Layer, Option, Schema } from 'effect'
import { KeyValueStore } from 'effect/persistence'

import { Agenda, SavedPlan } from '#agenda.ts'
import { TaskSource, cacheKey } from '#services/tasks.ts'

/** The last plan, kept on this Mac so its blocks hold still and the page can show it at once. */
export class PlanStore extends Context.Service<
  PlanStore,
  {
    readonly scope: string
    readonly load: Effect.Effect<Option.Option<SavedPlan>>
    readonly save: (agenda: SavedPlan) => Effect.Effect<void>
  }
>()('task-river/PlanStore') {
  /** Needs a KeyValueStore: memory in tests, files in `state/` for real. */
  static readonly layer = Layer.effect(
    PlanStore,
    Effect.gen(function* planStore() {
      const { scope, legacyPlanKey } = yield* TaskSource
      const key = cacheKey(scope)
      const kv = yield* KeyValueStore.KeyValueStore
      const store = KeyValueStore.toSchemaStore(
        kv,
        Schema.Struct({ scope: Schema.Literal(scope), plan: SavedPlan })
      )
      const load = Effect.gen(function* load() {
        const saved = yield* store.get(key)
        if (Option.isSome(saved)) {
          return Option.some(saved.value.plan)
        }
        if (!legacyPlanKey) {
          return Option.none()
        }
        return yield* KeyValueStore.toSchemaStore(kv, Agenda).get(legacyPlanKey)
      })
      // The saved plan is a cache: losing it costs one slower read and one
      // reshuffle, so a bad or unwritable file is logged, not fatal.
      return PlanStore.of({
        scope,
        load: load.pipe(
          Effect.tapError((cause) =>
            Effect.logWarning('Ignoring the saved plan', cause)
          ),
          Effect.orElseSucceed(() => Option.none())
        ),
        save: (agenda) =>
          store.set(key, { scope, plan: agenda }).pipe(
            Effect.tapError((cause) =>
              Effect.logWarning('Could not save the plan', cause)
            ),
            Effect.ignore
          ),
      })
    })
  )

  /** Keeps the plan in `state/`, which Git ignores. */
  static readonly layerFile = PlanStore.layer.pipe(
    Layer.provide(KeyValueStore.layerFileSystem('state')),
    Layer.provide([BunFileSystem.layer, BunPath.layer])
  )
}
