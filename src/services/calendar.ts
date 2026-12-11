import { Context, DateTime, Effect, Layer, Schema } from 'effect'

import { SearchEvents } from '#domain/calendar.ts'
import type { CalendarEvent } from '#domain/calendar.ts'
import type { Interval } from '#domain/time.ts'
import { Executor } from '#services/executor.ts'
import type { ExecutorError } from '#services/executor.ts'

/** Fastmail reports no paging, so a result this long may be cut short. */
const LIMIT = 500

export class CalendarError extends Schema.TaggedError<CalendarError>()(
  'CalendarError',
  { message: Schema.String }
) {}

const iso = (t: DateTime.Utc) => DateTime.formatIso(t).replace('.000Z', 'Z')

const script = (range: Interval) => {
  const query = {
    after: iso(range.start),
    before: iso(range.end),
    limit: LIMIT,
  }
  return `return unpack(await tools.fastmail.org.zacharyfastmail.search_events(${JSON.stringify(query)}))`
}

export class Calendar extends Context.Service<
  Calendar,
  {
    /** Every event in `range`, across all calendars, or an error if the read may be incomplete. */
    readonly read: (
      range: Interval
    ) => Effect.Effect<readonly CalendarEvent[], ExecutorError | CalendarError>
  }
>()('task-river/services/Calendar') {
  static readonly layer = Layer.effect(
    Calendar,
    Effect.gen(function* layer() {
      const executor = yield* Executor
      const read = Effect.fn('Calendar.read')(function* read(range: Interval) {
        const events = yield* executor.run(script(range), SearchEvents)
        if (events.items.length >= LIMIT) {
          return yield* new CalendarError({
            message: `Fastmail returned ${LIMIT} events, so the read may be incomplete`,
          })
        }
        return events.items
      })
      return Calendar.of({ read })
    })
  )
}
