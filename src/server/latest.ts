import {
  Clock,
  Context,
  Data,
  DateTime,
  Effect,
  FiberHandle,
  Layer,
  Option,
  Ref,
  Schema,
  Semaphore,
} from 'effect'

import type { Agenda, CompleteTaskRequest, Latest } from '#agenda.ts'
import { replanFrom } from '#replan.ts'
import { ExecutorError } from '#services/executor.ts'
import { LiveServices } from '#services/live.ts'
import { OmniFocus } from '#services/omnifocus.ts'
import { PlanStore } from '#services/plan-store.ts'

/** A plan older than this is refreshed on the next view, and failed reads are retried no sooner. */
export const FRESH_MILLIS = 30_000
const REQUEST_TIMEOUT = '30 seconds'

export class RefreshFailed extends Schema.TaggedError<RefreshFailed>()(
  'RefreshFailed',
  { message: Schema.String }
) {}

export class StaleTask extends Data.TaggedError('StaleTask') {}

/**
 * Serves the newest plan at once and refreshes an old one in the background.
 * Only the very first read, with nothing saved, waits for OmniFocus.
 */
export const makeLatest = Effect.fnUntraced(function* makeLatest(
  refresh: (
    saved: Option.Option<Agenda>
  ) => Effect.Effect<Agenda, RefreshFailed>,
  store: PlanStore['Service'],
  write: OmniFocus['Service']['complete']
) {
  const cache = yield* Ref.make(yield* store.load)
  const problem = yield* Ref.make<string | null>(null)
  const attemptedAt = yield* Ref.make(Number.NEGATIVE_INFINITY)
  const background = yield* FiberHandle.make()
  // Serialize completions and publishing a new plan, leaving slow reads outside the lock.
  const lock = yield* Semaphore.make(1)

  const publish = Effect.fnUntraced(function* publish(agenda: Agenda) {
    yield* Ref.set(cache, Option.some(agenda))
    yield* Ref.set(problem, null)
    yield* store.save(agenda)
  })

  const read = Ref.get(cache).pipe(
    Effect.flatMap(refresh),
    Effect.timeoutOrElse({
      duration: REQUEST_TIMEOUT,
      orElse: () =>
        Effect.fail(new RefreshFailed({ message: 'Agenda refresh timed out' })),
    }),
    Effect.tapError(({ message }) => Ref.set(problem, message))
  )

  const first = lock.withPermit(
    Effect.flatMap(
      Ref.get(cache),
      Option.match({
        onSome: Effect.succeed,
        onNone: () => read.pipe(Effect.tap(publish)),
      })
    )
  )

  const refreshInBackground = read.pipe(
    Effect.flatMap((agenda) => lock.withPermit(publish(agenda))),
    Effect.ignore
  )

  const get: Effect.Effect<Latest, RefreshFailed> = Effect.gen(function* get() {
    const current = yield* Ref.get(cache)
    if (Option.isNone(current)) {
      return { agenda: yield* first, refreshing: false, problem: null }
    }
    const now = yield* Clock.currentTimeMillis
    const old =
      current.value.signal === 'PENDING' ||
      now - DateTime.toEpochMillis(current.value.now) > FRESH_MILLIS
    // Claimed before forking, so views arriving together start one read.
    const claimed =
      old &&
      (yield* Ref.modify(attemptedAt, (last) =>
        now - last > FRESH_MILLIS ? [true, now] : [false, last]
      ))
    if (claimed) {
      yield* FiberHandle.run(background, refreshInBackground, {
        onlyIfMissing: true,
        startImmediately: false,
      })
    }
    return {
      agenda: current.value,
      refreshing: Option.isSome(yield* FiberHandle.get(background)),
      problem: yield* Ref.get(problem),
    }
  })
  const complete = Effect.fn('LatestAgenda.complete')(
    function* complete({ id, planTime }: CompleteTaskRequest) {
      const current = yield* Ref.get(cache)
      const agenda = Option.getOrUndefined(current)
      const block = agenda?.blocks.find((b) => b.id === id)
      if (
        !agenda ||
        !block ||
        DateTime.toEpochMillis(agenda.now) !== planTime
      ) {
        return yield* new StaleTask()
      }
      yield* write(block).pipe(
        Effect.timeoutOrElse({
          duration: REQUEST_TIMEOUT,
          orElse: () =>
            Effect.fail(
              new ExecutorError({ message: 'OmniFocus completion timed out' })
            ),
        })
      )
      yield* publish({
        ...agenda,
        blocks: agenda.blocks.filter((b) => b.id !== id),
        signal: 'PENDING',
        headline: 'Waiting for an updated plan.',
      })
      yield* Ref.set(attemptedAt, yield* Clock.currentTimeMillis)
      // Replace any read begun before completion so it cannot restore the released block.
      yield* FiberHandle.run(background, refreshInBackground, {
        startImmediately: false,
      })
    },
    Effect.asVoid,
    Effect.uninterruptible,
    Semaphore.withPermit(lock)
  )
  return { get, complete }
})

// Build live services per operation so missing configuration fails the request only.
const refreshAgenda = (saved: Option.Option<Agenda>) =>
  replanFrom(saved).pipe(
    Effect.map(({ view }) => view),
    Effect.provide(LiveServices),
    Effect.mapError(({ message }) => new RefreshFailed({ message }))
  )

const completeTask: OmniFocus['Service']['complete'] = (block) =>
  OmniFocus.use((omni) => omni.complete(block)).pipe(
    Effect.provide(LiveServices),
    Effect.mapError((cause) =>
      cause._tag === 'UnverifiedOccurrence'
        ? cause
        : new ExecutorError({ message: 'OmniFocus completion failed', cause })
    )
  )

export class LatestAgenda extends Context.Service<
  LatestAgenda,
  Effect.Success<ReturnType<typeof makeLatest>>
>()('task-river/LatestAgenda') {
  static readonly layer = Layer.effect(
    LatestAgenda,
    PlanStore.use((store) => makeLatest(refreshAgenda, store, completeTask))
  )
}
