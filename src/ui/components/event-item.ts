// @effect-diagnostics experimentalApiUsage:off
import { mdiLockOutline } from '@mdi/js'
import type { Html } from 'effect/ui/html'

import type { AgendaEvent } from '#agenda.ts'
import { AgendaRow } from '#ui/components/agenda-row.ts'
import { Icon } from '#ui/components/icon.ts'

export const EventItem = <M>(h: Html.H<M>, event: AgendaEvent) =>
  AgendaRow(h, event)
    .key(`event:${event.id}`)
    .class('-mx-1.5 my-1.5 rounded-lg bg-event px-1.5')
    .children(
      h.small
        .class(
          'flex shrink-0 items-center gap-1 pr-1 text-[13px] text-foreground/75'
        )
        .children(Icon(h, mdiLockOutline).class('size-4'), 'Fixed')
    )
