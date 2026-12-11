// @effect-diagnostics experimentalApiUsage:off unstableApiUsage:off
import { Option, Schema } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { Component, Head } from 'effect/ui'
import { Html, HtmlHead } from 'effect/ui/html'

import { AppRoute } from '#routes.ts'
import { Week } from '#ui/components/week.ts'
import { GetAgenda } from '#ui/get-agenda.ts'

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
