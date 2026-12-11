// @effect-diagnostics experimentalApiUsage:off
import { DateTime } from 'effect'
import type { Html } from 'effect/ui/html'

import type { Latest } from '#agenda.ts'
import type { ActionId } from '#domain/omnifocus.ts'
import { planningDays } from '#domain/plan.ts'
import { localDate } from '#domain/time.ts'
import type { TaskMessage } from '#ui/complete-task.ts'
import { Day } from '#ui/components/day.ts'
import { WeekHeader } from '#ui/components/week-header.ts'

export const Week = (
  h: Html.H<typeof TaskMessage.Type>,
  latest: Latest,
  pending: ActionId | null
) => {
  const { events, blocks, now } = latest.agenda
  const planTime = DateTime.toEpochMillis(now)
  const items = [...events, ...blocks].toSorted(
    (a, b) => DateTime.toEpochMillis(a.start) - DateTime.toEpochMillis(b.start)
  )
  return h.div.class('mx-auto max-w-2xl').children(
    WeekHeader(h, latest),
    planningDays(now).map((day) =>
      Day(
        h,
        day,
        items.filter((item) => localDate(item.start) === day),
        planTime,
        pending
      )
    )
  )
}
