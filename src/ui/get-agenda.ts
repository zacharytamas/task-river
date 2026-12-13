// @effect-diagnostics experimentalApiUsage:off unstableApiUsage:off
import { Effect, Schema } from 'effect'
import { HttpClient, HttpClientResponse } from 'effect/http'
import { Query, QueryPersistence } from 'effect/ui'

import { Latest } from '#agenda.ts'

export class AgendaUnavailable extends Schema.TaggedError<AgendaUnavailable>()(
  'AgendaUnavailable',
  { message: Schema.String }
) {}

const unavailable = (message: string) => new AgendaUnavailable({ message })

/** The newest plan the server has, for this source. */
export class GetAgenda extends Query.Service<GetAgenda>()(
  'task-river/GetAgenda',
  {
    success: Latest,
    error: AgendaUnavailable,
    persist: true,
    staleTime: '1 minute',
    // Ask again soon while the server reads a newer plan, else once a minute.
    refetchInterval: (result) =>
      result._tag === 'Success' && result.value.refreshing
        ? '2 seconds'
        : '1 minute',
    // Only the browser asks, so a server render never waits on task reads.
    server: false,
  }
) {
  static readonly persistence = (scope: string) =>
    QueryPersistence.layerKvs({
      prefix: `task-river-v4-${scope}`,
      maxAge: '1 day',
    })

  static readonly layer = (scope: string) =>
    this.toLayer(
      Effect.gen(function* getAgenda() {
        const client = yield* HttpClient.HttpClient
        return () =>
          client.get('/api/agenda').pipe(
            Effect.mapError((e) => unavailable(e.message)),
            Effect.flatMap((response) =>
              response.status === 200
                ? HttpClientResponse.schemaBodyJson(Latest)(response).pipe(
                    Effect.mapError((e) => unavailable(e.message)),
                    Effect.filterOrFail(
                      (value) => value.scope === scope,
                      () =>
                        unavailable('Task source changed. Reload this page.')
                    )
                  )
                : response.text.pipe(
                    Effect.mapError((e) => unavailable(e.message)),
                    Effect.flatMap((text) => Effect.fail(unavailable(text)))
                  )
            )
          )
      })
    )
}
