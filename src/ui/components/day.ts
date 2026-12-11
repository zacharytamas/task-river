// @effect-diagnostics experimentalApiUsage:off
import type { Html } from 'effect/ui/html'

import type { Interval, LocalDate } from '#domain/time.ts'
import { clock, dateOf } from '#report.ts'

export interface DayEntry extends Interval {
  readonly key: string
  readonly title: string
  readonly kind: 'event' | 'block' | 'active'
  readonly estimated: boolean
}

export const Day = <M>(
  h: Html.H<M>,
  day: LocalDate,
  items: readonly DayEntry[]
) =>
  h.section.key(day).children(
    h.h2(dateOf(day)),
    items.length === 0
      ? h.p.class('empty').children('Nothing planned.')
      : h.ol(
          items.map((e) =>
            h.li
              .key(e.key)
              .class(e.kind)
              .children(
                h.time(`${clock(e.start)}–${clock(e.end)}`),
                h.span(e.title),
                e.estimated ? null : h.small('no estimate')
              )
          )
        )
  )
