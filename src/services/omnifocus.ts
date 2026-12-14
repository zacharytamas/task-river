import { Effect, Layer, Option, Schema } from 'effect'

import type { ScheduleCatalog } from '#domain/schedule.ts'
import { ActionId } from '#domain/task.ts'
import type { Action, Proof, TaskOccurrence } from '#domain/task.ts'
import configured from '#omnifocus-schedules.json'
import { Schedules } from '#schedule-config.ts'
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

/** OmniFocus tag ID to Task River schedule ID. Descendant tags carry the same schedule. */
const TagSchedules = Schema.Record(Schema.String, Schema.NonEmptyString)
export type TagSchedules = typeof TagSchedules.Type
const validMapping = Schema.is(TagSchedules)

const Read = Schema.Struct({
  snapshot: Snapshot,
  tagged: Schema.optionalKey(
    Schema.Record(
      Schema.String,
      Schema.Struct({
        tasks: Schema.Array(Schema.Struct({ id: ActionId })),
        // Any omitted match would let a restricted task run outside its schedule.
        omitted: Schema.Literal(0),
      })
    )
  ),
})

const script = (tags: readonly string[]) =>
  `const snapshot = unpack(await tools.swiss.org.swiss.omnifocus_schedule_snapshot({}))
if ('tags' in snapshot) return { snapshot }
const tagged = {}
for (const tag of ${JSON.stringify(tags)}) tagged[tag] = unpack(await tools.swiss.org.swiss.omnifocus_find_tasks({ tag }))
return { snapshot, tagged }`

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

const mappingFor = (schedules: TagSchedules, catalog: ScheduleCatalog) => {
  if (
    !validMapping(schedules) ||
    Object.keys(schedules).some((tag) => !tag.trim())
  ) {
    return Effect.fail(
      new TaskReadError({
        message:
          'Invalid OmniFocus schedule mapping. Expected tag IDs mapped to schedule IDs.',
      })
    )
  }
  const mapping = new Map(Object.entries(schedules))
  // Checking unused entries too keeps a typo from surfacing only once a task gets the tag.
  return [...mapping.values()].every((id) => catalog.has(id))
    ? Effect.succeed(mapping)
    : Effect.fail(
        new TaskReadError({
          message: 'The OmniFocus schedule mapping names an unknown schedule.',
        })
      )
}

const assignments = Effect.fnUntraced(function* assignments(
  { snapshot: { tasks, tags }, tagged }: typeof Read.Type,
  mapping: ReadonlyMap<string, string>
) {
  const result = new Map<ActionId, Set<string>>()
  const assign = (task: ActionId, schedules: Iterable<string>) => {
    for (const schedule of schedules) {
      result.set(task, (result.get(task) ?? new Set()).add(schedule))
    }
  }
  if (!tags) {
    if (!tagged) {
      return yield* invalidTags()
    }
    // A tag lookup includes descendant tags and tasks outside the remaining backlog.
    for (const [tag, schedule] of mapping) {
      const matches = tagged[tag]
      if (!matches) {
        return yield* invalidTags()
      }
      for (const task of matches.tasks) {
        assign(task.id, [schedule])
      }
    }
    return result
  }
  const parents = new Map(tags.map((t) => [t.id, t.parentId]))
  if (
    parents.size !== tags.length ||
    [...mapping.keys()].some((tag) => !parents.has(tag))
  ) {
    return yield* invalidTags()
  }
  const inherited = new Map<string, string[]>()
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
    inherited.set(
      tag.id,
      [...path].flatMap((ancestor) => mapping.get(ancestor) ?? [])
    )
  }
  for (const task of tasks) {
    if (!task.tagIds || task.tagIds.some((id) => !parents.has(id))) {
      return yield* invalidTags()
    }
    for (const tag of task.tagIds) {
      assign(task.id, inherited.get(tag) ?? [])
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
  read: typeof Read.Type,
  mapping: ReadonlyMap<string, string>
) {
  const { tasks } = read.snapshot
  // A missing token in a newer snapshot must never enable an older write.
  const legacy = tasks.every((t) => t.completionToken === undefined)
  const scheduled = yield* assignments(read, mapping)
  return yield* snapshot({
    actions: tasks.map((task) => {
      const {
        availability: _availability,
        repeat: _repeat,
        completionToken: _token,
        tagIds: _tags,
        ...action
      } = task
      return {
        ...action,
        scheduleIds: [...(scheduled.get(task.id) ?? [])].toSorted(),
        hold: holdFor(task),
      }
    }),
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
  store = 'local',
  schedules: TagSchedules = configured
) => {
  const source = TaskSource.of({
    scope: `omnifocus/${store}`,
    label: 'OmniFocus',
    ...(store === 'local' ? { legacyPlanKey: 'plan' } : {}),
    read: Effect.gen(function* read() {
      const mapping = yield* mappingFor(schedules, yield* Schedules)
      const result = yield* Executor.use((client) =>
        client.run(script([...mapping.keys()]), Read)
      ).pipe(
        Effect.provide(executor),
        Effect.mapError(
          (cause) =>
            new TaskReadError({
              message: `Could not read OmniFocus tasks. ${executorReadMessage(cause)}`,
              cause,
            })
        )
      )
      return yield* normalize(result, mapping)
    }),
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
