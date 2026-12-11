// @effect-diagnostics experimentalApiUsage:off
import { DateTime } from 'effect'
import type { Html } from 'effect/ui/html'

import { USABLE_MINUTES } from '#domain/pressure.ts'
import type { Interval } from '#domain/time.ts'
import { agendaDuration, clock } from '#report.ts'

const MINUTE = 60_000

export const FreeTime = <M>(h: Html.H<M>, gap: Interval) => {
  // Only advertise whole minutes fully inside the opening.
  const start = Math.ceil(DateTime.toEpochMillis(gap.start) / MINUTE)
  const end = Math.floor(DateTime.toEpochMillis(gap.end) / MINUTE)
  if (end - start < USABLE_MINUTES) {
    return null
  }
  return h.li
    .key(`free:${start}`)
    .class('flex items-center gap-3 py-2 text-sm text-room')
    .children(
      h.time
        .class('w-18 shrink-0 tabular-nums')
        .children(clock(DateTime.makeUnsafe(start * MINUTE))),
      h.span
        .class('font-medium')
        .children(`${agendaDuration(end - start)} free`),
      h.span.class('flex-1 border-t border-dashed border-room/50')
    )
}
