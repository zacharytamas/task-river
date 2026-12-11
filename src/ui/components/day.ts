// @effect-diagnostics experimentalApiUsage:off
import type { Html } from 'effect/ui/html'

import type { AgendaBlock, AgendaEvent } from '#agenda.ts'
import type { ActionId } from '#domain/omnifocus.ts'
import type { LocalDate } from '#domain/time.ts'
import { clock, dateOf } from '#report.ts'
import { TaskMessage } from '#ui/complete-task.ts'

export type DayEntry = { readonly key: string } & (
  | (AgendaEvent & { readonly kind: 'event' })
  | (AgendaBlock & { readonly kind: 'block' | 'active' })
)

export const Day = (
  h: Html.H<typeof TaskMessage.Type>,
  day: LocalDate,
  items: readonly DayEntry[],
  planTime: number,
  pending: ActionId | null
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
                h.span(
                  e.title,
                  e.kind === 'event' || e.estimated
                    ? null
                    : h.small('no estimate')
                ),
                e.kind === 'event'
                  ? null
                  : h.button
                      .attr('type', 'button')
                      .attr('aria-label', `Complete ${e.title} in OmniFocus`)
                      .disabled(pending !== null)
                      .on(
                        'click',
                        TaskMessage.ClickedComplete({ id: e.id, planTime })
                      )
                      .children(pending === e.id ? 'Completing…' : 'Complete')
              )
          )
        )
  )
