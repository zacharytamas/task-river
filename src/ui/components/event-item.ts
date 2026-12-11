// @effect-diagnostics experimentalApiUsage:off
import type { Html } from 'effect/ui/html'

import type { AgendaEvent } from '#agenda.ts'
import { AgendaRow } from '#ui/components/agenda-row.ts'

export const EventItem = <M>(h: Html.H<M>, event: AgendaEvent) =>
  AgendaRow(h, event)
    .key(`event:${event.id}`)
    .class('items-baseline rounded-r-md border-event bg-event/15 pr-3')
    .children(
      h.small
        .class(
          'py-1 text-xs font-semibold tracking-wider text-foreground/70 uppercase'
        )
        .children('Fixed')
    )
