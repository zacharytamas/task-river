// @effect-diagnostics experimentalApiUsage:off
import { DateTime, Duration } from 'effect'
import type { Html } from 'effect/ui/html'

import type { Interval } from '#domain/time.ts'
import { agendaDuration, clock } from '#report.ts'

export const FreeTime = <M>(h: Html.H<M>, gap: Interval) => {
  const minutes = Math.floor(
    Duration.toMinutes(DateTime.distance(gap.start, gap.end))
  )
  return h.li
    .key(`free:${DateTime.toEpochMillis(gap.start)}`)
    .class('flex items-center gap-3 py-2 text-sm text-room')
    .children(
      h.time.class('w-18 shrink-0 tabular-nums').children(clock(gap.start)),
      h.span.class('font-medium').children(`${agendaDuration(minutes)} free`),
      h.span.class('flex-1 border-t border-dashed border-room/50')
    )
}
