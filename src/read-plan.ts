import { DateTime, Effect } from 'effect'

import { DEFAULT_MINUTES, PLANNING_DAYS } from '#domain/plan.ts'
import { planAndAssess } from '#domain/pressure.ts'
import type { ActionId, TaskOccurrence } from '#domain/task.ts'
import { addDays, localDate, midnight } from '#domain/time.ts'
import type { Interval } from '#domain/time.ts'
import { Schedules } from '#schedule-config.ts'
import { Calendar } from '#services/calendar.ts'
import { TaskSource, TaskReadError } from '#services/tasks.ts'

/**
 * Reads tasks and events, then plans and assesses the week.
 * `savedBlocks` are the blocks the last plan committed to, so they hold still.
 */
export const readPlan = Effect.fn('readPlan')(function* readPlan(
  savedBlocks: ReadonlyMap<ActionId, Interval & TaskOccurrence>
) {
  const source = yield* TaskSource
  const calendar = yield* Calendar
  const now = yield* DateTime.now
  const today = localDate(now)
  const [backlog, events] = yield* Effect.all(
    [
      source.read,
      calendar.read({
        start: midnight(today),
        end: midnight(addDays(today, PLANNING_DAYS)),
      }),
    ],
    { concurrency: 'unbounded' }
  )
  const schedules = yield* Schedules
  if (
    backlog.actions.some((a) => a.scheduleIds.some((id) => !schedules.has(id)))
  ) {
    return yield* new TaskReadError({
      message: 'The task snapshot references an unknown schedule.',
    })
  }
  const timed = events.filter((e) => !e.isAllDay)
  const input = {
    now,
    actions: backlog.actions,
    schedules,
    busy: timed.map((e) => ({ start: e.start, end: e.end })),
    savedBlocks: new Map(
      [...savedBlocks].filter(([id, block]) => {
        const previous = block.proof?.occurrence
        const current = backlog.proofs.get(id)?.occurrence
        return !previous || !current || previous === current
      })
    ),
    defaultMinutes: DEFAULT_MINUTES,
  }
  return {
    input,
    proofs: backlog.proofs,
    events: timed,
    ...planAndAssess(input),
  }
})

export type ReadPlan = Effect.Success<ReturnType<typeof readPlan>>
