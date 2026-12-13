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
      'agenda-row border-dashed border-task/45 bg-break py-2 text-[13px] font-semibold text-task tabular-nums'
    )
    .children(
      Icon(h, mdiCoffeeOutline).class('-ml-2 size-5 justify-self-center'),
      h.time.class('agenda-time bg-task/10').children(clock(gap.start)),
      h.span(`${agendaDuration(minutes)} free`)
    )
}
