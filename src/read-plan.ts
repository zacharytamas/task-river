import { DateTime, Effect } from 'effect'

import { DEFAULT_MINUTES, PLANNING_DAYS, plan } from '#domain/plan.ts'
import { assess } from '#domain/pressure.ts'
import type { ActionId, TaskOccurrence } from '#domain/task.ts'
import { addDays, contains, localDate, midnight } from '#domain/time.ts'
import type { Interval, LocalDate } from '#domain/time.ts'
import { defaultSchedules } from '#schedule-config.ts'
import { Calendar } from '#services/calendar.ts'
import { TaskSource } from '#services/tasks.ts'

/**
 * Reads tasks and events, then plans and assesses the week.
 * `savedBlocks` are the blocks the last plan committed to, so they hold still.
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
    schedules: defaultSchedules,
    busy: timed.map((e) => ({ start: e.start, end: e.end })),
    savedBlocks: retained,
    ...(released ? { releasedUntil: released } : {}),
    defaultMinutes: DEFAULT_MINUTES,
  }
  const placements = plan(input)
  return {
    input,
    proofs: backlog.proofs,
    events: timed,
    placements,
    pressure: assess(input, placements),
  }
})

export type ReadPlan = Effect.Success<ReturnType<typeof readPlan>>
