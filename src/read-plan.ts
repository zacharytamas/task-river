import { DateTime, Effect, Option } from 'effect'

import type { ActionId, TaskOccurrence } from '#domain/omnifocus.ts'
import { DEFAULT_MINUTES, PLANNING_DAYS, plan } from '#domain/plan.ts'
import { assess } from '#domain/pressure.ts'
import { addDays, localDate, wallClock } from '#domain/time.ts'
import type { Interval } from '#domain/time.ts'
import { Calendar } from '#services/calendar.ts'
import { OmniFocus } from '#services/omnifocus.ts'

const midnight = (day: string) =>
  Option.getOrThrow(wallClock(`${day}T00:00:00`))

/**
 * Reads OmniFocus and Fastmail, then plans and assesses the week.
 * `savedBlocks` are the blocks the last plan committed to, so they hold still.
 */
export const readPlan = Effect.fn('readPlan')(function* readPlan(
  savedBlocks: ReadonlyMap<ActionId, Interval & TaskOccurrence>
) {
  const omnifocus = yield* OmniFocus
  const calendar = yield* Calendar
  const now = yield* DateTime.now
  const today = localDate(now)
  const [backlog, events] = yield* Effect.all(
    [
      omnifocus.read,
      calendar.read({
        start: midnight(today),
        end: midnight(addDays(today, PLANNING_DAYS)),
      }),
    ],
    { concurrency: 'unbounded' }
  )
  const timed = events.filter((e) => !e.isAllDay)
  const input = {
    now,
    actions: backlog.actions,
    evening: backlog.evening,
    busy: timed.map((e) => ({ start: e.start, end: e.end })),
    savedBlocks,
    defaultMinutes: DEFAULT_MINUTES,
  }
  const placements = plan(input)
  return {
    input,
    events: timed,
    placements,
    pressure: assess(input, placements),
  }
})

export type ReadPlan = Effect.Success<ReturnType<typeof readPlan>>
