// @effect-diagnostics experimentalApiUsage:off
import { DateTime } from 'effect'
import type { Html } from 'effect/ui/html'

import type { AgendaBlock, AgendaEvent, Latest } from '#agenda.ts'
import type { ActionId } from '#domain/omnifocus.ts'
import { dayWindow, planningDays } from '#domain/plan.ts'
import { usableOpenings } from '#domain/pressure.ts'
import { byStart, localDate } from '#domain/time.ts'
import type { LocalDate } from '#domain/time.ts'
import type { TaskMessage } from '#ui/complete-task.ts'
import { Day } from '#ui/components/day.ts'
import { WeekHeader } from '#ui/components/week-header.ts'

const itemsForDay = (
  day: LocalDate,
  now: DateTime.Utc,
  items: readonly (AgendaBlock | AgendaEvent)[]
) => {
  const bookings = items.filter((item) => localDate(item.start) === day)
  const [first] = bookings
  const last = bookings.at(-1)
  if (!first || !last) {
    return bookings
  }
  const window = dayWindow(day)
  const start = DateTime.max(now, DateTime.max(window.start, first.end))
  const end = DateTime.min(window.end, last.start)
  if (DateTime.Order(start, end) >= 0) {
    return bookings
  }
  // A commitment that started yesterday can still cover today's gaps.
  const gaps = usableOpenings({ start, end }, items)
  return [...bookings, ...gaps].toSorted(byStart)
}

export const Week = (
  h: Html.H<typeof TaskMessage.Type>,
  latest: Latest,
  pending: ActionId | null
) => {
  const { events, blocks, now } = latest.agenda
  const planTime = DateTime.toEpochMillis(now)
  const items = [...events, ...blocks].toSorted(byStart)
  return h.div.class('mx-auto max-w-2xl').children(
    WeekHeader(h, latest),
    planningDays(now).map((day) =>
      Day(h, day, itemsForDay(day, now, items), planTime, pending)
    )
  )
}
