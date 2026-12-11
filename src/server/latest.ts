import {
  Clock,
  Context,
  DateTime,
  Effect,
  Layer,
  Option,
  Ref,
  Schema,
  Semaphore,
} from 'effect'

import type { Agenda, Latest } from '../agenda.ts'
import { replan } from '../replan.ts'
import { LiveServices } from '../services/live.ts'
import { PlanStore } from '../services/plan-store.ts'

/** A plan older than this is refreshed on the next view, and failed reads are retried no sooner. */
export const FRESH_MILLIS = 30_000

export class RefreshFailed extends Schema.TaggedError<RefreshFailed>()(
  'RefreshFailed',
  { message: Schema.String }
) {}

/**
 * Serves the newest plan at once and refreshes an old one in the background.
 * Only the very first read, with nothing saved, waits for OmniFocus.
 */
export const makeLatest = Effect.fnUntraced(function* makeLatest(
  refresh: Effect.Effect<Agenda, RefreshFailed>,
  saved: Option.Option<Agenda>
) {
  const cache = yield* Ref.make(saved)
  const problem = yield* Ref.make<string | null>(null)
  const attemptedAt = yield* Ref.make(Number.NEGATIVE_INFINITY)
  const running = yield* Ref.make(false)
  // One read at a time: concurrent views share it instead of each asking OmniFocus.
  const lock = yield* Semaphore.make(1)
  const scope = yield* Effect.scope

  const attempt = Effect.gen(function* attempt() {
    const agenda = yield* refresh.pipe(
      Effect.tapError(({ message }) => Ref.set(problem, message))
    )
    yield* Ref.set(cache, Option.some(agenda))
    yield* Ref.set(problem, null)
    return agenda
  })

  const first = Semaphore.withPermit(lock)(
    Effect.flatMap(
      Ref.get(cache),
      Option.match({ onSome: Effect.succeed, onNone: () => attempt })
    )
  )

  const get: Effect.Effect<Latest, RefreshFailed> = Effect.gen(function* get() {
    const current = yield* Ref.get(cache)
    if (Option.isNone(current)) {
      return { agenda: yield* first, refreshing: false, problem: null }
    }
    const now = yield* Clock.currentTimeMillis
    const old = now - DateTime.toEpochMillis(current.value.now) > FRESH_MILLIS
    // Claimed before forking, so views arriving together start one read.
    const claimed =
      old &&
      (yield* Ref.modify(attemptedAt, (last) =>
        now - last > FRESH_MILLIS ? [true, now] : [false, last]
      ))
    if (claimed) {
      yield* Ref.set(running, true)
      yield* Effect.forkIn(
        Semaphore.withPermitsIfAvailable(
          lock,
          1
        )(Effect.ignore(attempt)).pipe(
          Effect.ensuring(Ref.set(running, false))
        ),
        scope
      )
    }
    return {
      agenda: current.value,
      refreshing: yield* Ref.get(running),
      problem: yield* Ref.get(problem),
    }
  })
  return get
})

export class LatestAgenda extends Context.Service<
  LatestAgenda,
  { readonly get: Effect.Effect<Latest, RefreshFailed> }
>()('task-river/LatestAgenda') {
  static readonly layer = Layer.effect(
    LatestAgenda,
    Effect.gen(function* latestAgenda() {
      const store = yield* PlanStore
      const refresh = replan.pipe(
        Effect.map(({ view }) => view),
        // Built per read, so a missing token fails that read, not the server.
        Effect.provide(LiveServices),
        Effect.provideService(PlanStore, store),
        Effect.mapError(({ message }) => new RefreshFailed({ message }))
      )
      return LatestAgenda.of({
        get: yield* makeLatest(refresh, yield* store.load),
      })
    })
  )
}
