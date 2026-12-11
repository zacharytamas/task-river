// @effect-diagnostics experimentalApiUsage:off
import { DateTime } from 'effect'
import type { Html } from 'effect/ui/html'

import type { Agenda, Latest } from '#agenda.ts'
import type { ActionId } from '#domain/omnifocus.ts'
import { planningDays } from '#domain/plan.ts'
import { localDate } from '#domain/time.ts'
import { clock } from '#report.ts'
import type { TaskMessage } from '#ui/complete-task.ts'
import { Day } from '#ui/components/day.ts'
import type { DayEntry } from '#ui/components/day.ts'

const entries = (agenda: Agenda): DayEntry[] =>
  [
    ...agenda.events.map((e) => ({
      ...e,
      key: `event:${e.id}`,
      kind: 'event' as const,
    })),
    ...agenda.blocks.map((b) => ({
      ...b,
      key: `block:${b.id}`,
      kind: b.placement === 'Active' ? ('active' as const) : ('block' as const),
    })),
  ].toSorted(
    (a, b) => DateTime.toEpochMillis(a.start) - DateTime.toEpochMillis(b.start)
  )

const freshness = ({ agenda, refreshing }: Latest) =>
  `Updated ${clock(agenda.now)}${refreshing ? ', checking for changes…' : ''}`

export const Week = (
  h: Html.H<typeof TaskMessage.Type>,
  latest: Latest,
  pending: ActionId | null
) => {
  const { agenda, problem } = latest
  const all = entries(agenda)
  return h.div(
    h.header
      .class('signal', agenda.signal.toLowerCase())
      .children(
        h.p(agenda.headline),
        h.p
          .class('caveat')
          .children('Calendar space is not a promise of productive capacity.'),
        h.p.class('caveat').children(freshness(latest)),
        problem === null
          ? null
          : h.p.attr('role', 'alert').children(`Could not refresh: ${problem}`)
      ),
    planningDays(agenda.now).map((day) =>
      Day(
        h,
        day,
        all.filter((e) => localDate(e.start) === day),
        DateTime.toEpochMillis(agenda.now),
        pending
      )
    )
  )
}
