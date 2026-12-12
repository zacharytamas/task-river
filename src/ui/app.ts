// @effect-diagnostics experimentalApiUsage:off unstableApiUsage:off
import { Layer, Option, Schema } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { Component, Head } from 'effect/ui'
import { Html, HtmlHead } from 'effect/ui/html'

import { ActionId } from '#domain/omnifocus.ts'
import { AppRoute } from '#routes.ts'
import { AgendaTab, AppMessage } from '#ui/app-message.ts'
import { CompleteTask } from '#ui/complete-task.ts'
import { Week } from '#ui/components/week.ts'
import { GetAgenda } from '#ui/get-agenda.ts'

export const AppNoDeps = Html.component({
  name: 'App',
  props: Schema.Struct({ route: AppRoute }),
  model: Schema.Struct({
    route: AppRoute,
    pending: Schema.NullOr(ActionId),
    problem: Schema.NullOr(Schema.String),
    tab: AgendaTab,
  }),
  message: AppMessage,
  queries: {
    agenda: { query: GetAgenda, args: () => ({}) },
  },
}).make({
  init: ($) => ({
    route: $.props.route,
    pending: null,
    problem: null,
    tab: 'Today' as const,
  }),
  update: {
    ClickedComplete: ($, { id, planTime }) =>
      $.model.pending === null
        ? $.evolve({ pending: id, problem: null }).run(
            CompleteTask.make({ id, planTime })
          )
        : $.model,
    FinishedCompletion: ($, { problem }) =>
      $.evolve({ pending: null, problem }),
    SelectedAgendaTab: ($, { tab }) => $.evolve({ tab }),
  },
  head: () => [Head.title('Task River'), HtmlHead.lang('en')],
  view: (h, { route, pending, problem, tab }) =>
    AppRoute.match(route, {
      Week: () =>
        h.div(
          problem === null ? null : h.p.attr('role', 'alert').children(problem),
          AsyncResult.match(h.queries.agenda, {
            onInitial: () => h.p('Reading OmniFocus and Fastmail…'),
            onFailure: (failure) =>
              h.p.attr('role', 'alert').children(
                Option.match(AsyncResult.error(failure), {
                  onNone: () => 'The plan could not be read.',
                  onSome: (e) => e.message,
                })
              ),
            onSuccess: ({ value }) => Week(h, value, pending, tab),
          })
        ),
      NotFound: () => h.p('Page not found.'),
    }),
})

export const App = AppNoDeps.pipe(
  Component.provide(Layer.merge(GetAgenda.layer, CompleteTask.layer))
)
