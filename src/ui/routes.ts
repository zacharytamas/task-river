// @effect-diagnostics experimentalApiUsage:off
import { Route } from 'effect/ui'

export const AppRoute = Route.union({
  Week: Route.make('/'),
  NotFound: Route.make('/*'),
})
