// @effect-diagnostics experimentalApiUsage:off
import type { Html } from 'effect/ui/html'

import type { AgendaBlock, AgendaEvent } from '#agenda.ts'
import { clockRange } from '#report.ts'

export const AgendaRow = <M>(h: Html.H<M>, item: AgendaBlock | AgendaEvent) =>
  h.li
    .class('mb-0.5 flex items-baseline gap-3 border-l-3 py-1 pl-2')
    .children(
      h.time.class('whitespace-nowrap tabular-nums').children(clockRange(item)),
      h.span
        .class('flex-1 wrap-anywhere')
        .children(
          item.title,
          'estimated' in item && !item.estimated
            ? h.small.class('ml-2 text-muted').children('no estimate')
            : null
        )
    )
