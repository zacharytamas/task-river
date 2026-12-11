// @effect-diagnostics experimentalApiUsage:off unstableApiUsage:off
import { DateTime, Option, Schema } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { Component, Head } from 'effect/ui'
import { Html, HtmlHead } from 'effect/ui/html'

import type { Agenda, Latest } from '../agenda.ts'
import { planningDays } from '../domain/plan.ts'
import { localDate } from '../domain/time.ts'
import type { Interval } from '../domain/time.ts'
import { clock, dateOf } from '../report.ts'
import { GetAgenda } from './get-agenda.ts'
import { AppRoute } from './routes.ts'

interface Entry extends Interval {
  readonly key: string
  readonly title: string
  readonly kind: 'event' | 'block' | 'active'
  readonly estimated: boolean
}

const entries = (agenda: Agenda): Entry[] =>
  [
    ...agenda.events.map((e) => ({
      ...e,
      key: `event:${e.id}`,
      kind: 'event' as const,
      estimated: true,
    })),
    ...agenda.blocks.map((b) => ({
      ...b,
      key: `block:${b.id}`,
      kind: b.placement === 'Active' ? ('active' as const) : ('block' as const),
    })),
  ].toSorted(
    (a, b) => DateTime.toEpochMillis(a.start) - DateTime.toEpochMillis(b.start)
  )

const Day = <M>(h: Html.H<M>, day: string, items: readonly Entry[]) =>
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

const freshness = ({ agenda, refreshing }: Latest) =>
  `Updated ${clock(agenda.now)}${refreshing ? ', checking for changes…' : ''}`

const Week = <M>(h: Html.H<M>, latest: Latest) => {
  const { agenda, problem } = latest
  const all = entries(agenda)
  return h.div(
    h.header
      .class('signal', agenda.signal.toLowerCase())
      .children(
        h.p(agenda.headline),
        h.p
          .class('caveat')
          .children('Calendar space is not a promise of productive capacity.'),
        h.p.class('caveat').children(freshness(latest)),
        problem === null
          ? null
          : h.p.attr('role', 'alert').children(`Could not refresh: ${problem}`)
      ),
    planningDays(agenda.now).map((day) =>
      Day(
        h,
        day,
        all.filter((e) => localDate(e.start) === day)
      )
    )
  )
}

export const AppNoDeps = Html.component({
  name: 'App',
  props: Schema.Struct({ route: AppRoute }),
  model: Schema.Struct({ route: AppRoute }),
  message: Schema.Never,
  queries: {
    agenda: { query: GetAgenda, args: () => ({}) },
  },
}).make({
  init: ($) => ({ route: $.props.route }),
  update: ($) => $.model,
  head: () => [Head.title('Task River'), HtmlHead.lang('en')],
  view: (h, { route }) =>
    AppRoute.match(route, {
      Week: () =>
        AsyncResult.match(h.queries.agenda, {
          onInitial: () => h.p('Reading OmniFocus and Fastmail…'),
          onFailure: (failure) =>
            h.p.attr('role', 'alert').children(
              Option.match(AsyncResult.error(failure), {
                onNone: () => 'The plan could not be read.',
                onSome: (e) => e.message,
              })
            ),
          onSuccess: ({ value }) => Week(h, value),
        }),
      NotFound: () => h.p('Page not found.'),
    }),
})

export const App = AppNoDeps.pipe(Component.provide(GetAgenda.layer))
