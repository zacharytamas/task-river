// @effect-diagnostics experimentalApiUsage:off unstableApiUsage:off
import { Layer, Option, Schema } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { Component, Head } from 'effect/ui'
import { Html, HtmlHead } from 'effect/ui/html'

import { ActionId } from '#domain/task.ts'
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
    ClickedComplete: ($, { id, revision }) =>
      $.model.pending === null
        ? $.evolve({ pending: id, problem: null }).run(
            CompleteTask.make({ id, revision })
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
          h.div
            .class('river-mark')
            .attrs({ role: 'img', 'aria-label': 'Task River' }),
          problem === null ? null : h.p.attr('role', 'alert').children(problem),
          AsyncResult.match(h.queries.agenda, {
            onInitial: () =>
              h.p
                .class('py-4 text-center text-sm text-muted')
                .children('Reading tasks and events…'),
            onFailure: (failure) => {
              const message = Option.match(AsyncResult.error(failure), {
                onNone: () => 'The plan could not be read.',
                onSome: (e) => e.message,
              })
              return Option.match(failure.previousSuccess, {
                onNone: () => h.p.attr('role', 'alert').children(message),
                onSome: ({ value }) =>
                  Week(
                    h,
                    {
                      ...value,
                      refreshing: failure.waiting,
                      problem: message,
                    },
                    pending,
                    tab
                  ),
              })
            },
            onSuccess: ({ value, waiting }) =>
              Week(
                h,
                { ...value, refreshing: waiting || value.refreshing },
                pending,
                tab
              ),
          })
        ),
      NotFound: () => h.p('Page not found.'),
    }),
})

export const appFor = (scope: string, label: string) =>
  AppNoDeps.pipe(
    Component.provide(
      Layer.merge(GetAgenda.layer(scope), CompleteTask.layer(label))
    )
  )
