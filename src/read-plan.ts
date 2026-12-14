import { DateTime, Effect } from 'effect'

import { DEFAULT_MINUTES, PLANNING_DAYS } from '#domain/plan.ts'
import { planAndAssess } from '#domain/pressure.ts'
import type { ActionId, TaskOccurrence } from '#domain/task.ts'
import { addDays, contains, localDate, midnight } from '#domain/time.ts'
import type { Interval, LocalDate } from '#domain/time.ts'
import { Schedules } from '#schedule-config.ts'
import { Calendar } from '#services/calendar.ts'
import { TaskSource, TaskReadError } from '#services/tasks.ts'

/**
 * Reads tasks and events, then plans and assesses the week.
 * After an early finish, prior bookings break ties without reserving future time.
 */
export const readPlan = Effect.fn('readPlan')(function* readPlan(
  savedBlocks: ReadonlyMap<ActionId, Interval & TaskOccurrence>,
  releasedUntil?: DateTime.Utc
) {
  const source = yield* TaskSource
  const calendar = yield* Calendar
  const readCalendar = (day: LocalDate) =>
    calendar.read({
      start: midnight(day),
      end: midnight(addDays(day, PLANNING_DAYS)),
    })
  let day = localDate(yield* DateTime.now)
  const [backlog, initialEvents] = yield* Effect.all(
    [source.read, readCalendar(day)],
    { concurrency: 'unbounded' }
  )
  let events = initialEvents
  let now = yield* DateTime.now
  while (localDate(now) !== day) {
    day = localDate(now)
    events = yield* readCalendar(day)
    now = yield* DateTime.now
  }
  const schedules = yield* Schedules
  if (
    backlog.actions.some((a) => a.scheduleIds.some((id) => !schedules.has(id)))
  ) {
    return yield* new TaskReadError({
      message: 'The task snapshot references an unknown schedule.',
    })
  }
  const timed = events.filter((e) => !e.isAllDay)
  const open = new Set(backlog.actions.map((task) => task.id))
  const retained = new Map<ActionId, Interval & TaskOccurrence>()
  let released = releasedUntil
  for (const [id, block] of savedBlocks) {
    const previous = block.proof?.occurrence
    const current = backlog.proofs.get(id)?.occurrence
    if (open.has(id) && (!previous || !current || previous === current)) {
      retained.set(id, block)
    } else if (contains(block, now)) {
      // The current task also frees its remaining time when finished in the source app.
      released = block.end
    }
  }
  const input = {
    now,
    actions: backlog.actions,
    schedules,
    busy: timed.map((e) => ({ start: e.start, end: e.end })),
    savedBlocks: retained,
    ...(released ? { releasedUntil: released } : {}),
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
