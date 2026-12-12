// @effect-diagnostics experimentalApiUsage:off
import type { Html } from 'effect/ui/html'

import type { AgendaEvent } from '#agenda.ts'
import { clockRange } from '#report.ts'

export const EventItem = <M>(h: Html.H<M>, event: AgendaEvent) =>
  h.li
    .key(`event:${event.id}`)
    .class('event')
    .children(h.time(clockRange(event)), h.span(event.title))
