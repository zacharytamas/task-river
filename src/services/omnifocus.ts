import { Context, Effect, Layer, Schema } from 'effect'

import { ActionId, Snapshot } from '#domain/omnifocus.ts'
import type { Action } from '#domain/omnifocus.ts'
import { Executor } from '#services/executor.ts'
import type { ExecutorError } from '#services/executor.ts'

/** The OmniFocus tag `Slot/Evening`. */
const EVENING_TAG = 'fgwMbsDcY56'

const Read = Schema.Struct({
  snapshot: Snapshot,
  evening: Schema.Struct({
    tasks: Schema.Array(Schema.Struct({ id: ActionId })),
    // Any omitted match would let an evening-only task slip into the daytime.
    omitted: Schema.Literal(0),
  }),
})

const SCRIPT = `const [snapshot, evening] = await Promise.all([
  tools.swiss.org.swiss.omnifocus_schedule_snapshot({}),
  tools.swiss.org.swiss.omnifocus_find_tasks({ tag: '${EVENING_TAG}' }),
])
return { snapshot: unpack(snapshot), evening: unpack(evening) }`

export interface Backlog {
  /** Every remaining action and action group. */
  readonly actions: readonly Action[]
  /** Actions tagged to fit only in the evening. */
  readonly evening: ReadonlySet<ActionId>
}

export class OmniFocus extends Context.Service<
  OmniFocus,
  { readonly read: Effect.Effect<Backlog, ExecutorError> }
>()('task-river/services/OmniFocus') {
  static readonly layer = Layer.effect(
    OmniFocus,
    Effect.gen(function* layer() {
      const executor = yield* Executor
      const read = executor.run(SCRIPT, Read).pipe(
        Effect.map(({ snapshot, evening }) => ({
          actions: snapshot.tasks,
          evening: new Set(evening.tasks.map((t) => t.id)),
        })),
        Effect.withSpan('OmniFocus.read')
      )
      return OmniFocus.of({ read })
    })
  )
}
