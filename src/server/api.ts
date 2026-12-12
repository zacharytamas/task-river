// Effect's HTTP modules are still marked unstable.
// @effect-diagnostics unstableApiUsage:off
import { Effect } from 'effect'
import { HttpRouter, HttpServerResponse } from 'effect/http'

import { Latest } from '#agenda.ts'
import { LatestAgenda } from '#server/latest.ts'

const latestJson = HttpServerResponse.schemaJson(Latest)

/** The JSON the UI reads: the newest plan, refreshed in the background when old. */
export const Api = HttpRouter.addAll(
  // Captured once when the routes are built: the cache outlives every request.
  Effect.gen(function* api() {
    const latest = yield* LatestAgenda
    return [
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
