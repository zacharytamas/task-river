// @effect-diagnostics experimentalApiUsage:off unstableApiUsage:off
import { Layer } from 'effect'
import { FetchHttpClient } from 'effect/http'
import { layerHttp } from 'effect/ui/html/HtmlServerHttp'
import { document } from 'virtual:effect/ui/document'

import { Api } from '../server/api.ts'
import { LatestAgenda } from '../server/latest.ts'
import { PlanStore } from '../services/plan-store.ts'
import { App } from './app.ts'
import { AppRoute } from './routes.ts'

const Pages = layerHttp(App, {
  routes: AppRoute,
  document,
  base: import.meta.env.BASE_URL,
}).pipe(
  // The agenda query runs only in the browser, so the server never fetches through this.
  Layer.provide(FetchHttpClient.layer)
)

export default Layer.mergeAll(Api, Pages).pipe(
  Layer.provide(LatestAgenda.layer),
  Layer.provide(PlanStore.layerFile)
)

/** Nothing is prerendered: every page shows live data. */
export const prerender: string[] = []
