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
  return h.header(
    h.div
      .class('flex items-center justify-between gap-4')
      .children(
        h.h1
          .class('shrink-0 text-2xl font-bold tracking-tight')
          .children('Up next'),
        h.span
          .class('text-right text-[13px] text-muted tabular-nums')
          .children(freshness)
      ),
    h.div
      .class('mt-3 border-l-3 pl-3 text-sm', signalColors[agenda.signal])
      .children(
        h.p.class('m-0').children(agenda.headline),
        h.p
          .class('mt-1 mb-0 text-[13px] text-muted')
          .children('Calendar space is not a promise of productive capacity.')
      ),
    problem === null
      ? null
      : h.p.attr('role', 'alert').children(`Could not refresh: ${problem}`)
  )
}
