// @effect-diagnostics experimentalApiUsage:off
import type { Html } from 'effect/ui/html'

import type { AgendaEvent } from '#agenda.ts'
import { AgendaRow } from '#ui/components/agenda-row.ts'

export const EventItem = <M>(h: Html.H<M>, event: AgendaEvent) =>
  AgendaRow(h, event).key(`event:${event.id}`).class('border-event text-muted')
