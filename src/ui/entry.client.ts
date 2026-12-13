// @effect-diagnostics experimentalApiUsage:off unstableApiUsage:off
import { Effect, Layer } from 'effect'
import { FetchHttpClient } from 'effect/http'
import { KeyValueStore } from 'effect/persistence'
import { Router } from 'effect/ui'
import { BrowserRouter, HtmlHydrate } from 'effect/ui/html'

import { AppRoute } from '#routes.ts'
import { appFor } from '#ui/app.ts'
import { GetAgenda } from '#ui/get-agenda.ts'

const tabPersistence = (scope: string) => {
  let storage: Storage
  try {
    storage = window.sessionStorage
  } catch {
    return Layer.empty
  }
  return GetAgenda.persistence(scope).pipe(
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

const source = document.querySelector<HTMLMetaElement>(
  'meta[name="task-source"]'
)
if (!source?.content || !source.dataset.label) {
  throw new Error('Missing task source')
}
const scope = source.content
HtmlHydrate.hydrate(
  appFor(scope, decodeURIComponent(source.dataset.label)),
  Router.props(AppRoute),
  element('app'),
  JSON.parse(element('state').textContent ?? '{}')
).pipe(
  Layer.provide([
    tabPersistence(scope),
    BrowserRouter.layer({ routes: AppRoute }),
    FetchHttpClient.layer,
  ]),
  Layer.launch,
  Effect.runFork
)
