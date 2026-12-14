import { Effect, Layer, Option, Schema } from 'effect'

import { ActionId } from '#domain/task.ts'
import type { Action, Proof, TaskOccurrence } from '#domain/task.ts'
import {
  Executor,
  ExecutorError,
  executorReadMessage,
} from '#services/executor.ts'
import { Snapshot } from '#services/swiss.ts'
import type { Action as SwissTask } from '#services/swiss.ts'
import {
  TaskSource,
  TaskReadError,
  CompletionApprovalRequired,
  CompletionUnconfirmed,
  UnverifiedOccurrence,
  paired,
  snapshot,
} from '#services/tasks.ts'

/** The OmniFocus tag `Slot/Evening`. */
const EVENING_TAG = 'fgwMbsDcY56'

const Read = Schema.Struct({
  snapshot: Snapshot,
  evening: Schema.optionalKey(
    Schema.Struct({
      tasks: Schema.Array(Schema.Struct({ id: ActionId })),
      // Any omitted match would let an evening-only task slip into the daytime.
      omitted: Schema.Literal(0),
    })
  ),
})

const SCRIPT = `const snapshot = unpack(await tools.swiss.org.swiss.omnifocus_schedule_snapshot({}))
if ('tags' in snapshot) return { snapshot }
const evening = unpack(await tools.swiss.org.swiss.omnifocus_find_tasks({ tag: '${EVENING_TAG}' }))
return { snapshot, evening }`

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

const invalidTags = () =>
  new TaskReadError({ message: 'Incomplete OmniFocus tag hierarchy.' })

const eveningIds = Effect.fnUntraced(function* eveningIds({
  snapshot: { tasks, tags },
  evening,
}: typeof Read.Type) {
  if (!tags) {
    if (!evening) {
      return yield* invalidTags()
    }
    // The separate tag lookup can include tasks outside the remaining backlog.
    return new Set(tasks.map((t) => t.id)).intersection(
      new Set(evening.tasks.map((t) => t.id))
    )
  }
  const parents = new Map(tags.map((t) => [t.id, t.parentId]))
  if (parents.size !== tags.length || !parents.has(EVENING_TAG)) {
    return yield* invalidTags()
  }
  const eveningTags = new Set<string>()
  for (const tag of tags) {
    const path = new Set<string>()
    let id: string | null = tag.id
    while (id !== null) {
      if (path.has(id)) {
        return yield* invalidTags()
      }
      path.add(id)
      const parent = parents.get(id)
      if (parent === undefined) {
        return yield* invalidTags()
      }
      id = parent
    }
    if (path.has(EVENING_TAG)) {
      eveningTags.add(tag.id)
    }
  }
  const result = new Set<ActionId>()
  for (const task of tasks) {
    if (!task.tagIds || task.tagIds.some((id) => !parents.has(id))) {
      return yield* invalidTags()
    }
    if (task.tagIds.some((id) => eveningTags.has(id))) {
      result.add(task.id)
    }
  }
  return result
})

const proofFor = (task: SwissTask, legacy: boolean): Proof | undefined => {
  // An explicit null also covers children of a repeating project that cannot be verified.
  if (task.completionToken !== undefined) {
    return task.completionToken === null
      ? undefined
      : { occurrence: null, evidence: task.completionToken, conditional: true }
  }
  if (legacy && !task.repeat) {
    return { occurrence: null, evidence: 'check-nonrepeat' }
  }
  return undefined
}

const normalize = Effect.fnUntraced(function* normalize(
  read: typeof Read.Type
) {
  const { tasks } = read.snapshot
  // A missing token in a newer snapshot must never enable an older write.
  const legacy = tasks.every((t) => t.completionToken === undefined)
  return yield* snapshot({
    actions: tasks.map((task) => {
      const {
        availability: _availability,
        repeat: _repeat,
        completionToken: _token,
        tagIds: _tags,
        ...action
      } = task
      return { ...action, hold: holdFor(task) }
    }),
    evening: yield* eveningIds(read),
    proofs: new Map(
      tasks.flatMap((task) => {
        const proof = proofFor(task, legacy)
        return proof ? [[task.id, proof] as const] : []
      })
    ),
  })
})

const CurrentTask = Schema.Struct({
  id: ActionId,
  repeat: Schema.optionalKey(
    Schema.NullOr(Schema.Struct({ rule: Schema.String }))
  ),
})

const complete = Effect.fn('OmniFocus.complete')(function* complete({
  id,
  title,
  proof,
}: TaskOccurrence) {
  const executor = yield* Executor
  if (proof?.conditional) {
    const address = 'tools.swiss.org.swiss.omnifocus_complete_scheduled_task'
    const input = { id, completionToken: proof.evidence }
    const receipt = yield* executor.run(
      `return unpack(await ${address}(${JSON.stringify(input)}))`,
      Schema.Struct({
        id: Schema.Literal(id),
        outcome: Schema.Literals(['completed', 'changed']),
      }),
      { address, args: input }
    )
    if (receipt.outcome === 'changed') {
      return yield* new UnverifiedOccurrence()
    }
    return
  }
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

const canComplete = (task: TaskOccurrence) =>
  task.proof?.conditional === true || task.proof?.evidence === 'check-nonrepeat'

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
      link: (target) => {
        const link = {
          label: source.label,
          href: `omnifocus:///task/${encodeURIComponent(target.id)}`,
        }
        return canComplete(target) ? { sourceLink: link } : { external: link }
      },
      complete: (target) => {
        if (!canComplete(target)) {
          return Effect.fail(new UnverifiedOccurrence())
        }
        return complete(target).pipe(
          Effect.provide(executor),
          Effect.mapError((cause) => {
            if (
              cause instanceof ExecutorError &&
              cause.message === 'Executor requires approval'
            ) {
              return new CompletionApprovalRequired()
            }
            return cause instanceof UnverifiedOccurrence
              ? cause
              : new CompletionUnconfirmed({ cause })
          })
        )
      },
    }),
  }
}
