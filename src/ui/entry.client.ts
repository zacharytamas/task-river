// @effect-diagnostics experimentalApiUsage:off unstableApiUsage:off
import { Effect, Layer } from 'effect'
import { FetchHttpClient } from 'effect/http'
import { KeyValueStore } from 'effect/persistence'
import { Router } from 'effect/ui'
import { BrowserRouter, HtmlHydrate } from 'effect/ui/html'

import { AppRoute } from '#routes.ts'
import { App } from '#ui/app.ts'
import { GetAgenda } from '#ui/get-agenda.ts'

const tabPersistence = () => {
  let storage: Storage
  try {
    storage = window.sessionStorage
  } catch {
    return Layer.empty
  }
  return GetAgenda.persistence.pipe(
    Layer.provide(KeyValueStore.layerStorage(() => storage))
  )
}

const element = (id: string) => {
  const found = document.querySelector(`#${id}`)
  if (found === null) {
    throw new Error(`The page has no #${id} element`)
  }
  return found
}

HtmlHydrate.hydrate(
  App,
  Router.props(AppRoute),
  element('app'),
  JSON.parse(element('state').textContent ?? '{}')
).pipe(
  Layer.provide([
    tabPersistence(),
    BrowserRouter.layer({ routes: AppRoute }),
    FetchHttpClient.layer,
  ]),
  Layer.launch,
  Effect.runFork
)
