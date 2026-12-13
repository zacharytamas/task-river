// @effect-diagnostics experimentalApiUsage:off
import { DateTime } from 'effect'
import type { Html } from 'effect/ui/html'

import type { AgendaBlock, AgendaEvent, Latest } from '#agenda.ts'
import type { ActionId } from '#domain/omnifocus.ts'
import { dayWindow, planningDays } from '#domain/plan.ts'
import { usableOpenings } from '#domain/pressure.ts'
import { addDays, byStart, midnight } from '#domain/time.ts'
import type { LocalDate } from '#domain/time.ts'
import type { AgendaTab, AppMessage } from '#ui/app-message.ts'
import { AgendaTabs } from '#ui/components/agenda-tabs.ts'
import { Day } from '#ui/components/day.ts'
import { WeekHeader } from '#ui/components/week-header.ts'

const daySlice = {
  Today: [0, 1],
  Tomorrow: [1, 2],
  Later: [2],
} as const satisfies Record<AgendaTab, readonly [number, number?]>

const itemsForDay = (
  day: LocalDate,
  now: DateTime.Utc,
  items: readonly (AgendaBlock | AgendaEvent)[]
) => {
  const from = midnight(day)
  const until = midnight(addDays(day, 1))
  const bookings = items
    .filter(
      (item) =>
        DateTime.Order(item.start, until) < 0 &&
        (DateTime.Order(item.start, from) >= 0 ||
          DateTime.Order(item.end, from) > 0)
    )
    .map((item) => ({
      ...item,
      start: DateTime.max(item.start, from),
      end: DateTime.min(item.end, until),
    }))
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
  const gaps = usableOpenings({ start, end }, bookings)
  return [...bookings, ...gaps].toSorted(byStart)
}

export const Week = (
  h: Html.H<typeof AppMessage.Type>,
  latest: Latest,
  pending: ActionId | null,
  tab: AgendaTab
) => {
  const { events, blocks, now } = latest.agenda
  const planTime = DateTime.toEpochMillis(now)
  const items = [...events, ...blocks].toSorted(byStart)
  return h.div.class('mx-auto max-w-2xl').children(
    WeekHeader(h, latest),
    AgendaTabs(
      h,
      tab,
      planningDays(now)
        .slice(...daySlice[tab])
        .map((day) =>
          Day(h, day, itemsForDay(day, now, items), planTime, pending)
        )
    )
  )
}
