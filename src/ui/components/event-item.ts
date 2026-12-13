// @effect-diagnostics experimentalApiUsage:off
import { mdiCalendarMonthOutline } from '@mdi/js'
import type { Html } from 'effect/ui/html'

import type { AgendaEvent } from '#agenda.ts'
import { AgendaRow } from '#ui/components/agenda-row.ts'
import { Icon } from '#ui/components/icon.ts'

export const EventItem = <M>(h: Html.H<M>, event: AgendaEvent) =>
  AgendaRow(h, event)
    .key(`event:${event.id}`)
    .children(
      Icon(h, mdiCalendarMonthOutline).class(
        'col-start-1 row-start-1 -ml-2 size-5 justify-self-center text-fixed'
      ),
      h.span.class('sr-only').children('Fixed')
    )
