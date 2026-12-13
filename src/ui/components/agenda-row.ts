// @effect-diagnostics experimentalApiUsage:off
import { mdiChevronDown, mdiClockOutline } from '@mdi/js'
import { DateTime, Duration } from 'effect'
import type { Html } from 'effect/ui/html'

import type { AgendaBlock, AgendaEvent } from '#agenda.ts'
import { agendaDuration, clock } from '#report.ts'
import { Icon } from '#ui/components/icon.ts'

const durationLabel = (item: AgendaBlock | AgendaEvent) => {
  const minutes = Duration.toMinutes(DateTime.distance(item.start, item.end))
  return minutes > 0 && minutes < 1
    ? '<1 min'
    : agendaDuration(Math.round(minutes))
}

export const AgendaRow = <M>(h: Html.H<M>, item: AgendaBlock | AgendaEvent) => {
  const task = 'placement' in item
  const active = task && item.placement === 'Active'
  const timing = h.span
    .class('flex flex-col items-start gap-0.5 tabular-nums')
    .children(
      h.time
        .class(
          'agenda-time',
          !task && 'bg-fixed/10 text-fixed',
          active && 'active-time inline-flex items-center gap-0.5 pr-1',
          task && !active && 'task-time'
        )
        .children(
          clock(item.start),
          active ? Icon(h, mdiClockOutline).class('size-3 shrink-0') : null
        ),
      task
        ? null
        : h.small
            .class('text-xs/4 text-balance text-muted')
            .children(durationLabel(item))
    )
  const title = h.span
    .class(
      'min-w-0 flex-1 leading-tight font-semibold tracking-[-0.012em] wrap-anywhere'
    )
    .children(item.title)
  if (!task) {
    return h.li
      .class('agenda-row border-fixed/25 bg-event py-2 shadow-paper')
      .children(timing, title)
  }

  return h.li
    .class('agenda-row task-row')
    .children(
      h.details
        .class(
          'group col-start-2 col-end-4 row-start-1 row-end-3 grid grid-cols-subgrid grid-rows-subgrid'
        )
        .children(
          h.summary
            .class(
              'col-span-full -mx-2 grid min-h-13 cursor-pointer list-none grid-cols-subgrid items-center rounded-xl px-2 py-2'
            )
            .children(
              timing,
              h.span
                .class('flex items-center gap-2 sm:gap-4')
                .children(
                  title,
                  Icon(h, mdiChevronDown).class(
                    'size-4 shrink-0 text-muted group-open:rotate-180 motion-safe:transition-transform'
                  )
                )
            ),
          h.p
            .class(
              'flex flex-wrap gap-x-3 gap-y-1 border-t border-line/70 py-2 text-xs text-muted tabular-nums'
            )
            .children(
              h.span(`${durationLabel(item)} planned`),
              h.span(`Ends at ${clock(item.end)}`),
              item.estimated ? null : h.span('No estimate')
            )
        )
    )
}
