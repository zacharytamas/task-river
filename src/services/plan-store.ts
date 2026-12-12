// Effect's KeyValueStore is still marked unstable.
// @effect-diagnostics unstableApiUsage:off
import { BunFileSystem, BunPath } from '@effect/platform-bun'
import { Context, Effect, Layer, Option } from 'effect'
import { KeyValueStore } from 'effect/persistence'

import { Agenda } from '../agenda.ts'

const KEY = 'plan'

/** The last plan, kept on this Mac so its blocks hold still and the page can show it at once. */
export class PlanStore extends Context.Service<
  PlanStore,
  {
    readonly load: Effect.Effect<Option.Option<Agenda>>
    readonly save: (agenda: Agenda) => Effect.Effect<void>
  }
>()('task-river/PlanStore') {
  /** Needs a KeyValueStore: memory in tests, files in `state/` for real. */
  static readonly layer = Layer.effect(
    PlanStore,
    Effect.gen(function* planStore() {
      const store = KeyValueStore.toSchemaStore(
        yield* KeyValueStore.KeyValueStore,
        Agenda
      )
      // The saved plan is a cache: losing it costs one slower read and one
      // reshuffle, so a bad or unwritable file is logged, not fatal.
      return PlanStore.of({
        load: store.get(KEY).pipe(
          Effect.tapError((cause) =>
            Effect.logWarning('Ignoring the saved plan', cause)
          ),
          Effect.orElseSucceed(() => Option.none())
        ),
        save: (agenda) =>
          store.set(KEY, agenda).pipe(
            Effect.tapError((cause) =>
              Effect.logWarning('Could not save the plan', cause)
            ),
            Effect.ignore
          ),
      })
    })
  )

  /** Keeps the plan in `state/plan`, which Git ignores. */
  static readonly layerFile = PlanStore.layer.pipe(
    Layer.provide(KeyValueStore.layerFileSystem('state')),
    Layer.provide([BunFileSystem.layer, BunPath.layer])
  )
}
