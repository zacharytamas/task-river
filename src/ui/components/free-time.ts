// @effect-diagnostics experimentalApiUsage:off
import { mdiCoffeeOutline } from '@mdi/js'
import { DateTime, Duration } from 'effect'
import type { Html } from 'effect/ui/html'

import type { Interval } from '#domain/time.ts'
import { agendaDuration, clock } from '#report.ts'
import { Icon } from '#ui/components/icon.ts'

export const FreeTime = <M>(h: Html.H<M>, gap: Interval) => {
  const minutes = Math.floor(
    Duration.toMinutes(DateTime.distance(gap.start, gap.end))
  )
  return h.li
    .key(`free:${DateTime.toEpochMillis(gap.start)}`)
    .class(
      'rounded-[14px] border border-dashed border-task/45 bg-break px-3 py-2 text-task sm:px-4'
    )
    .children(
      h.span
        .class(
          'inline-flex items-center gap-1.5 rounded-md bg-task/10 px-2 py-0.5 text-[13px] font-semibold tabular-nums'
        )
        .children(
          h.time(clock(gap.start)),
          Icon(h, mdiCoffeeOutline).class('size-4'),
          h.span(`${agendaDuration(minutes)} free`)
        )
    )
}
