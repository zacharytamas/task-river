// @effect-diagnostics experimentalApiUsage:off
import { mdiCalendarMonthOutline } from '@mdi/js'
import type { Html } from 'effect/ui/html'

import type { AgendaBlock, AgendaEvent } from '#agenda.ts'
import type { ActionId } from '#domain/task.ts'
import type { Interval, LocalDate } from '#domain/time.ts'
import { dateOf } from '#report.ts'
import type { AppMessage } from '#ui/app-message.ts'
import { EventItem } from '#ui/components/event-item.ts'
import { FreeTime } from '#ui/components/free-time.ts'
import { Icon } from '#ui/components/icon.ts'
import { TaskItem } from '#ui/components/task-item.ts'

export const Day = (
  h: Html.H<typeof AppMessage.Type>,
  day: LocalDate,
  items: readonly (AgendaEvent | AgendaBlock | Interval)[],
  revision: string,
  pending: ActionId | null
) =>
  h.section.key(day).children(
    h.h2
      .class(
        'mt-4 mb-2 flex items-center gap-2 text-base font-semibold tracking-tight'
      )
      .children(
        Icon(h, mdiCalendarMonthOutline).class('size-5 text-calendar'),
        dateOf(day)
      ),
    items.length === 0
      ? h.p
          .class(
            'rounded-[14px] border border-line bg-paper px-3 py-3 text-sm text-muted'
          )
          .children('Nothing planned.')
      : h.ol.class('flex flex-col gap-2').children(
          items.map((item) => {
            if (!('id' in item)) {
              return FreeTime(h, item)
            }
            return 'placement' in item
              ? TaskItem(h, item, revision, pending)
              : EventItem(h, item)
          })
        )
  )
