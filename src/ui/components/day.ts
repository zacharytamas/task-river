// @effect-diagnostics experimentalApiUsage:off
import type { Html } from 'effect/ui/html'

import type { AgendaBlock, AgendaEvent } from '#agenda.ts'
import type { ActionId } from '#domain/omnifocus.ts'
import type { Interval, LocalDate } from '#domain/time.ts'
import { dateOf } from '#report.ts'
import type { TaskMessage } from '#ui/complete-task.ts'
import { EventItem } from '#ui/components/event-item.ts'
import { FreeTime } from '#ui/components/free-time.ts'
import { TaskItem } from '#ui/components/task-item.ts'

export const Day = (
  h: Html.H<typeof TaskMessage.Type>,
  day: LocalDate,
  items: readonly (AgendaEvent | AgendaBlock | Interval)[],
  planTime: number,
  pending: ActionId | null
) =>
  h.section.key(day).children(
    h.h2.class('mt-5 mb-2 text-base/[1.4] font-bold').children(dateOf(day)),
    items.length === 0
      ? h.p.class('text-muted').children('Nothing planned.')
      : h.ol.class('border-t border-muted/25').children(
          items.map((item) => {
            if (!('id' in item)) {
              return FreeTime(h, item)
            }
            return 'placement' in item
              ? TaskItem(h, item, planTime, pending)
              : EventItem(h, item)
          })
        )
  )
