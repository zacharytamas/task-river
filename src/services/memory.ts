import { Effect, Layer, Ref } from 'effect'

import type { Action } from '#domain/task.ts'
import {
  paired,
  snapshot,
  TaskSource,
  UnverifiedOccurrence,
} from '#services/tasks.ts'

export interface MemoryTask {
  readonly action: Action
  readonly occurrence: string
  readonly evening?: boolean
  readonly next?: MemoryTask
}

const issue = (task: MemoryTask) => ({
  ...task,
  evidence: crypto.randomUUID(),
})

export const memoryTasks = (scope: string, initial: readonly MemoryTask[]) =>
  Layer.unwrap(
    Effect.gen(function* buildMemory() {
      const state = yield* Ref.make(initial.map(issue))
      const source = TaskSource.of({
        scope: `memory/${scope}`,
        label: 'Memory',
        read: Ref.get(state).pipe(
          Effect.flatMap((tasks) =>
            snapshot({
              actions: tasks.map((t) => t.action),
              evening: new Set(
                tasks.filter((t) => t.evening).map((t) => t.action.id)
              ),
              proofs: new Map(
                tasks.map((t) => [
                  t.action.id,
                  { occurrence: t.occurrence, evidence: t.evidence },
                ])
              ),
            })
          )
        ),
      })
      return paired({
        source,
        complete: ({ id, proof }) =>
          Ref.modify(state, (tasks) => {
            const current = tasks.find((t) => t.action.id === id)
            if (
              !current ||
              current.action.kind !== 'action' ||
              current.evidence !== proof?.evidence ||
              current.occurrence !== proof.occurrence
            ) {
              return [false, tasks] as const
            }
            const remaining = tasks.flatMap((t) => {
              if (t === current) {
                return current.next ? [issue(current.next)] : []
              }
              if (current.next || !t.action.predecessorIds.includes(id)) {
                return [t]
              }
              return [
                {
                  ...t,
                  action: {
                    ...t.action,
                    predecessorIds: t.action.predecessorIds.filter(
                      (p) => p !== id
                    ),
                  },
                },
              ]
            })
            return [true, remaining] as const
          }).pipe(
            Effect.flatMap((ok) =>
              ok ? Effect.void : Effect.fail(new UnverifiedOccurrence())
            )
          ),
      })
    })
  )
