// @effect-diagnostics experimentalApiUsage:off
import type { Html } from 'effect/ui/html'

import type { Latest } from '#agenda.ts'
import { clock } from '#report.ts'

export const WeekHeader = <M>(
  h: Html.H<M>,
  { agenda, refreshing, problem }: Latest
) => {
  const freshness = `Updated ${clock(agenda.now)}${refreshing ? ', checking for changes…' : ''}`
  return h.header
    .class('signal', agenda.signal.toLowerCase())
    .children(
      h.p(agenda.headline),
      h.p
        .class('caveat')
        .children('Calendar space is not a promise of productive capacity.'),
      h.p.class('caveat').children(freshness),
      problem === null
        ? null
        : h.p.attr('role', 'alert').children(`Could not refresh: ${problem}`)
    )
}
