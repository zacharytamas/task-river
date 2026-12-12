import { Context, Data, DateTime, Effect, Layer, Schema } from 'effect'

import { ActionId, Snapshot } from '#domain/omnifocus.ts'
import type { Action, TaskOccurrence } from '#domain/omnifocus.ts'
import type { ExecutorError } from '#services/executor.ts'
import { Executor } from '#services/executor.ts'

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

export class UnverifiedOccurrence extends Data.TaggedError(
  'UnverifiedOccurrence'
) {}

const CurrentTask = Schema.Struct({
  deferDate: Schema.NullOr(Schema.String),
  repeat: Schema.NullOr(Schema.Struct({ rule: Schema.String })),
})

// Swiss reports a task's own dates in local minutes on the Executor Mac.
const localMinute = (date: DateTime.Utc | undefined | null) =>
  date &&
  DateTime.formatIsoZoned(DateTime.setZone(date, DateTime.zoneMakeLocal()))
    .slice(0, 16)
    .replace('T', ' ')

// Swiss checks only the task's own defer date at the moment of completion.
const sameOccurrence = (task: typeof CurrentTask.Type, block: TaskOccurrence) =>
  task.repeat === null ||
  (task.deferDate !== null &&
    task.deferDate === localMinute(block.effectiveDeferDate))

export interface Backlog {
  /** Every remaining action and action group. */
  readonly actions: readonly Action[]
  /** Actions tagged to fit only in the evening. */
  readonly evening: ReadonlySet<ActionId>
}

export class OmniFocus extends Context.Service<
  OmniFocus,
  {
    readonly read: Effect.Effect<Backlog, ExecutorError>
    readonly complete: (
      block: TaskOccurrence
    ) => Effect.Effect<void, ExecutorError | UnverifiedOccurrence>
  }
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
      const complete = Effect.fn('OmniFocus.complete')(function* complete(
        block: TaskOccurrence
      ) {
        const { id, title } = block
        // The schedule has inherited dates. Completion needs the task's own defer date.
        const task = yield* executor.run(
          `const found = unpack(await tools.swiss.org.swiss.omnifocus_find_tasks(${JSON.stringify({ text: title })}))
return found.tasks.find(t => t.id === ${JSON.stringify(id)}) ?? null`,
          Schema.NullOr(CurrentTask)
        )
        if (task === null || !sameOccurrence(task, block)) {
          return yield* new UnverifiedOccurrence()
        }
        const input = { tasks: [{ id, deferDate: task.deferDate }] }
        yield* executor.run(
          `return unpack(await tools.swiss.org.swiss.omnifocus_complete_tasks(${JSON.stringify(input)}))`,
          Schema.Struct({
            results: Schema.Tuple([
              Schema.Struct({
                id: Schema.Literal(id),
                completed: Schema.Struct({
                  status: Schema.Literal('Completed'),
                }),
              }),
            ]),
          })
        )
      })
      return OmniFocus.of({ read, complete })
    })
  )
}
