// @effect-diagnostics experimentalApiUsage:off unstableApiUsage:off
import { Effect, Layer } from 'effect'
import { FetchHttpClient } from 'effect/http'
import { layerHttp } from 'effect/ui/html/HtmlServerHttp'
import { document } from 'virtual:effect/ui/document'

import { AppRoute } from '#routes.ts'
import { Api } from '#server/api.ts'
import { LatestAgenda } from '#server/latest.ts'
import { ServerServices } from '#services/live.ts'
import { PlanStore } from '#services/plan-store.ts'
import { TaskSource, cacheKey } from '#services/tasks.ts'
import { appFor } from '#ui/app.ts'

const Pages = Layer.unwrap(
  TaskSource.use((source) => {
    const scope = cacheKey(source.scope)
    const label = encodeURIComponent(source.label)
    return Effect.succeed(
      layerHttp(appFor(scope, source.label), {
        routes: AppRoute,
        document: (page) =>
          document(page).replace(
            '<head>',
            `<head><meta name="task-source" content="${scope}" data-label="${label}">`
          ),
        base: import.meta.env.BASE_URL,
      }).pipe(
        // The agenda query runs only in the browser, so the server never fetches through this.
        Layer.provide(FetchHttpClient.layer)
      )
    )
  })
)

export default Layer.mergeAll(Api, Pages).pipe(
  Layer.provide(LatestAgenda.layer),
  Layer.provide(PlanStore.layerFile),
  Layer.provide(ServerServices)
)

/** Nothing is prerendered: every page shows live data. */
export const prerender: string[] = []
