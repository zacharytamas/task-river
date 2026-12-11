// @effect-diagnostics experimentalApiUsage:off
import type { Html } from 'effect/ui/html'

import type { Agenda, Latest } from '#agenda.ts'
import { clock } from '#report.ts'

const signalColors = {
  ROOM: 'border-room',
  TIGHT: 'border-tight',
  SLIPPING: 'border-slipping',
  PENDING: 'border-muted',
} satisfies Record<Agenda['signal'], string>

export const WeekHeader = <M>(
  h: Html.H<M>,
  { agenda, refreshing, problem }: Latest
) => {
  const freshness = `Updated ${clock(agenda.now)}${refreshing ? ', checking for changes…' : ''}`
  return h.header
    .class('mb-6 border-l-4 pl-3', signalColors[agenda.signal])
    .children(
      h.p(agenda.headline),
      h.p
        .class('text-muted')
        .children('Calendar space is not a promise of productive capacity.'),
      h.p.class('text-muted').children(freshness),
      problem === null
        ? null
        : h.p.attr('role', 'alert').children(`Could not refresh: ${problem}`)
    )
}
