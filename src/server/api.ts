// Effect's HTTP modules are still marked unstable.
// @effect-diagnostics unstableApiUsage:off
import { Effect } from 'effect'
import { HttpRouter, HttpServerRequest, HttpServerResponse } from 'effect/http'

import { CompleteTaskRequest, Latest } from '#agenda.ts'
import { LatestAgenda } from '#server/latest.ts'

const latestJson = HttpServerResponse.schemaJson(Latest)

const completeTask = (latest: LatestAgenda['Service']) =>
  Effect.gen(function* handleCompletion() {
    const { headers } = yield* HttpServerRequest.HttpServerRequest
    // Reject cross-site forms before decoding the body.
    if (
      headers['sec-fetch-site'] === 'cross-site' ||
      headers['content-type']?.split(';')[0]?.trim().toLowerCase() !==
        'application/json'
    ) {
      return HttpServerResponse.empty({ status: 403 })
    }
    const request = yield* HttpServerRequest.schemaBodyJson(CompleteTaskRequest)
    yield* latest.complete(request)
    return HttpServerResponse.empty({ status: 204 })
  }).pipe(
    Effect.catchTags({
      StaleTask: () =>
        Effect.succeed(HttpServerResponse.empty({ status: 409 })),
      UnverifiedOccurrence: () =>
        Effect.succeed(HttpServerResponse.empty({ status: 422 })),
      CompletionApprovalRequired: () =>
        Effect.succeed(HttpServerResponse.empty({ status: 428 })),
      CompletionUnconfirmed: () =>
        Effect.succeed(HttpServerResponse.empty({ status: 502 })),
      HttpServerError: () =>
        Effect.succeed(HttpServerResponse.empty({ status: 400 })),
      SchemaError: () =>
        Effect.succeed(HttpServerResponse.empty({ status: 400 })),
    })
  )

export const Api = HttpRouter.addAll(
  // Captured once when the routes are built: the cache outlives every request.
  Effect.gen(function* api() {
    const latest = yield* LatestAgenda
    return [
      HttpRouter.route('POST', '/api/tasks/complete', completeTask(latest)),
      HttpRouter.route(
        'GET',
        '/api/agenda',
        latest.get.pipe(
          Effect.flatMap((value) => latestJson(value)),
          // The message says what to fix, such as a missing token, and carries no secret.
          Effect.catchTag('RefreshFailed', ({ message }) =>
            Effect.succeed(HttpServerResponse.text(message, { status: 502 }))
          )
        )
      ),
    ]
  })
)
