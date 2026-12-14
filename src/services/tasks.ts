import { createHash } from 'node:crypto'

import { Context, Data, Effect, Layer } from 'effect'

import type { TaskOccurrence, TaskSnapshot } from '#domain/task.ts'

export class TaskReadError extends Data.TaggedError('TaskReadError')<{
  message: string
  cause?: unknown
}> {}
export class CompletionApprovalRequired extends Data.TaggedError(
  'CompletionApprovalRequired'
) {}
export class CompletionUnconfirmed extends Data.TaggedError(
  'CompletionUnconfirmed'
)<{ cause?: unknown }> {}
export class UnverifiedOccurrence extends Data.TaggedError(
  'UnverifiedOccurrence'
) {}

export const cacheKey = (scope: string) =>
  `plan-v2-${createHash('sha256').update(scope).digest('hex')}`

export class TaskSource extends Context.Service<
  TaskSource,
  {
    readonly scope: string
    readonly label: string
    readonly legacyPlanKey?: string
    readonly read: Effect.Effect<TaskSnapshot, TaskReadError>
  }
>()('task-river/TaskSource') {}

export class TaskCompletion extends Context.Service<
  TaskCompletion,
  {
    readonly source: TaskSource['Service']
    /** Where the task lives in its source app, and whether this provider can complete it. */
    readonly link?: (
      task: TaskOccurrence
    ) => { label: string; href: string; completable: boolean } | undefined
    readonly complete: (
      target: TaskOccurrence
    ) => Effect.Effect<
      void,
      UnverifiedOccurrence | CompletionApprovalRequired | CompletionUnconfirmed
    >
  }
>()('task-river/TaskCompletion') {}

export const paired = (provider: TaskCompletion['Service']) =>
  Layer.merge(
    Layer.succeed(TaskSource)(provider.source),
    Layer.succeed(TaskCompletion)(provider)
  )

export const snapshot = (value: TaskSnapshot) => {
  // Providers report only unfinished predecessors. A dangling edge means an incomplete read.
  const ids = new Set(value.actions.map((a) => a.id))
  if (
    ids.size !== value.actions.length ||
    value.actions.some((a) => a.predecessorIds.some((id) => !ids.has(id))) ||
    [...value.evening, ...value.proofs.keys()].some((id) => !ids.has(id))
  ) {
    return Effect.fail(
      new TaskReadError({
        message: 'The task snapshot contains duplicate or unknown IDs.',
      })
    )
  }
  return Effect.succeed(value)
}
