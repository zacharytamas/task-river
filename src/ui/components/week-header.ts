// @effect-diagnostics experimentalApiUsage:off
import { mdiSprout } from '@mdi/js'
import type { Html } from 'effect/ui/html'

import { problemText } from '#agenda.ts'
import type { Agenda, Latest } from '#agenda.ts'
import { clock } from '#report.ts'
import { Icon } from '#ui/components/icon.ts'

const signalColors = {
  ROOM: 'border-emerald-700/30 bg-room',
  TIGHT: 'border-amber-600/40 bg-tight',
  SLIPPING: 'border-calendar/45 bg-slipping',
  PENDING: 'border-line bg-track',
} satisfies Record<Agenda['signal'], string>

export const WeekHeader = <M>(
  h: Html.H<M>,
  { agenda, refreshing, problem }: Latest
) => {
  const freshness = `Updated ${clock(agenda.now)}${refreshing ? ', checking for changes…' : ''}`
  const prefix = `${agenda.signal}: `
  const problems = agenda.problems ?? []
  return h.header(
    h.div
      .class('flex items-baseline justify-between gap-4')
      .children(
        h.h1
          .class('shrink-0 text-[22px] font-bold tracking-tight')
          .children('Up next'),
        h.span
          .class('text-right text-[13px] text-muted tabular-nums')
          .children(freshness)
      ),
    h.p
      .class(
        'mt-2 rounded-2xl border px-3.5 py-3 text-sm wrap-anywhere shadow-paper',
        signalColors[agenda.signal]
      )
      .children(
        agenda.headline.startsWith(prefix)
          ? [
              h.strong
                .class(
                  'mb-1 flex items-center gap-1.5 text-base/5 font-semibold'
                )
                .children(
                  h.span
                    .class('lowercase first-letter:uppercase')
                    .children(agenda.signal),
                  Icon(h, mdiSprout).class(
                    'size-5 text-emerald-700 dark:text-emerald-400'
                  )
                ),
              agenda.headline.slice(prefix.length),
            ]
          : agenda.headline
      ),
    problems.length === 0
      ? null
      : h.ul
          .class(
            'mt-2 flex flex-col gap-1 rounded-2xl border border-amber-600/40 bg-tight px-3.5 py-3 text-sm wrap-anywhere shadow-paper'
          )
          .attr('aria-label', 'Scheduling problems')
          .children(
            problems.map((p) =>
              h.li.key(p.id).children(`"${p.title}": ${problemText(p)}`)
            )
          ),
    problem === null
      ? null
      : h.p.attr('role', 'alert').children(`Could not refresh: ${problem}`)
  )
}
