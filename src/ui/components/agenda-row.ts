// @effect-diagnostics experimentalApiUsage:off
import { mdiClockOutline } from '@mdi/js'
import { DateTime, Duration } from 'effect'
import type { Html } from 'effect/ui/html'

import type { AgendaBlock, AgendaEvent } from '#agenda.ts'
import { agendaDuration, clock } from '#report.ts'
import { Icon } from '#ui/components/icon.ts'

export const AgendaRow = <M>(h: Html.H<M>, item: AgendaBlock | AgendaEvent) => {
  const minutes = Duration.toMinutes(DateTime.distance(item.start, item.end))
  const task = 'placement' in item
  const active = task && item.placement === 'Active'
  return h.li
    .class(
      'flex items-center gap-2 rounded-[14px] border px-3 py-2 shadow-paper sm:gap-4 sm:px-4',
      task ? 'border-line bg-paper' : 'border-fixed/25 bg-event'
    )
    .children(
      h.span
        .class(
          'flex w-[29%] min-w-19 max-w-36 shrink-0 min-[390px]:min-w-28 flex-col items-start gap-0.5 tabular-nums'
        )
        .children(
          h.time
            .class(
              'inline-flex items-center gap-1 rounded-md px-2 text-[13px]/5 font-semibold',
              !task && 'bg-fixed/10 text-fixed',
              active && 'active-time',
              task && !active && 'task-time'
            )
            .children(
              active ? Icon(h, mdiClockOutline).class('size-3.5') : null,
              clock(item.start)
            ),
          h.small
            .class('flex flex-wrap gap-x-1 text-xs/4 text-muted')
            .children(
              h.span(
                minutes > 0 && minutes < 1
                  ? '<1 min'
                  : agendaDuration(Math.round(minutes))
              ),
              task && !item.estimated
                ? h.span
                    .class('min-[390px]:before:content-["·_"]')
                    .children('no estimate')
                : null
            )
        ),
      h.span
        .class(
          'min-w-0 flex-1 leading-tight font-semibold tracking-[-0.012em] wrap-anywhere'
        )
        .children(item.title)
    )
}
