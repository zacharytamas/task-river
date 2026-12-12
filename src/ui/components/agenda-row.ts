// @effect-diagnostics experimentalApiUsage:off
import { DateTime, Duration } from 'effect'
import type { Html } from 'effect/ui/html'

import type { AgendaBlock, AgendaEvent } from '#agenda.ts'
import { agendaDuration, clock } from '#report.ts'

export const AgendaRow = <M>(h: Html.H<M>, item: AgendaBlock | AgendaEvent) => {
  const minutes = Duration.toMinutes(DateTime.distance(item.start, item.end))
  return h.li
    .class('flex items-center gap-3 py-2')
    .children(
      h.span
        .class('w-18 shrink-0 tabular-nums')
        .children(
          h.time
            .class('block text-base/5 font-bold')
            .children(clock(item.start)),
          h.small
            .class('block text-[13px]/4 font-normal text-foreground/70')
            .children(
              minutes > 0 && minutes < 1
                ? '<1 min'
                : agendaDuration(Math.round(minutes))
            )
        ),
      h.span
        .class('flex-1 leading-tight wrap-anywhere')
        .children(
          item.title,
          'estimated' in item && !item.estimated
            ? h.small
                .class('block font-normal text-muted')
                .children('no estimate')
            : null
        )
    )
}
