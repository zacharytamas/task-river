import { Effect, Layer, Option, Schema } from 'effect'

import { ActionId } from '#domain/task.ts'
import type { Action, TaskOccurrence } from '#domain/task.ts'
import { Executor, executorReadMessage } from '#services/executor.ts'
import { Snapshot } from '#services/swiss.ts'
import type { Action as SwissTask } from '#services/swiss.ts'
import {
  TaskSource,
  TaskReadError,
  CompletionUnconfirmed,
  UnverifiedOccurrence,
  paired,
  snapshot,
} from '#services/tasks.ts'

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

const holdFor = (task: SwissTask): Action['hold'] => {
  const { blocked, reasons } = task.availability
  if (!blocked) {
    return null
  }
  if (reasons.includes('onHold')) {
    return 'OnHold'
  }
  const explained =
    reasons.length > 0 &&
    reasons.every((reason) => {
      if (reason === 'deferred') {
        return Option.isSome(task.effectiveDeferDate)
      }
      return reason === 'predecessor' && task.predecessorIds.length > 0
    })
  return explained ? null : 'BlockedUnexplained'
}

const normalize = (read: typeof Read.Type) => {
  const { tasks } = read.snapshot
  return snapshot({
    actions: tasks.map((task) => {
      const { availability: _availability, repeat: _repeat, ...action } = task
      return { ...action, hold: holdFor(task) }
    }),
    // The separate tag lookup can include tasks outside the remaining backlog.
    evening: new Set(tasks.map((t) => t.id)).intersection(
      new Set(read.evening.tasks.map((t) => t.id))
    ),
    proofs: new Map(
      tasks
        .filter((t) => t.repeat === null || t.repeat === undefined)
        .map((t) => [t.id, { occurrence: null, evidence: 'check-nonrepeat' }])
    ),
  })
}

const CurrentTask = Schema.Struct({
  id: ActionId,
  repeat: Schema.optionalKey(
    Schema.NullOr(Schema.Struct({ rule: Schema.String }))
  ),
})

const complete = Effect.fn('OmniFocus.complete')(function* complete({
  id,
  title,
}: TaskOccurrence) {
  const executor = yield* Executor
  const task = yield* executor.run(
    `const found = unpack(await tools.swiss.org.swiss.omnifocus_find_tasks(${JSON.stringify({ text: title })}))
return found.tasks.find(t => t.id === ${JSON.stringify(id)}) ?? null`,
    Schema.NullOr(CurrentTask)
  )
  if (task?.id !== id || task.repeat !== null) {
    return yield* new UnverifiedOccurrence()
  }
  // Swiss rejects a repeating task atomically when deferDate is omitted.
  yield* executor.run(
    `return unpack(await tools.swiss.org.swiss.omnifocus_complete_tasks(${JSON.stringify({ tasks: [{ id }] })}))`,
    Schema.Struct({
      results: Schema.Tuple([
        Schema.Struct({
          id: Schema.Literal(id),
          completed: Schema.Struct({ status: Schema.Literal('Completed') }),
        }),
      ]),
    })
  )
})

export const omniFocus = (
  executor: Layer.Layer<Executor, unknown>,
  store = 'local'
) => {
  const source = TaskSource.of({
    scope: `omnifocus/${store}`,
    label: 'OmniFocus',
    ...(store === 'local' ? { legacyPlanKey: 'plan' } : {}),
    read: Executor.use((client) => client.run(SCRIPT, Read)).pipe(
      Effect.provide(executor),
      Effect.mapError(
        (cause) =>
          new TaskReadError({
            message: `Could not read OmniFocus tasks. ${executorReadMessage(cause)}`,
            cause,
          })
      ),
      Effect.flatMap(normalize)
    ),
  })
  return {
    reader: Layer.succeed(TaskSource)(source),
    server: paired({
      source,
      complete: (target) => {
        if (target.proof?.evidence !== 'check-nonrepeat') {
          return Effect.fail(new UnverifiedOccurrence())
        }
        return complete(target).pipe(
          Effect.provide(executor),
          Effect.mapError((cause) =>
            cause instanceof UnverifiedOccurrence
              ? cause
              : new CompletionUnconfirmed({ cause })
          )
        )
      },
    }),
  }
}
