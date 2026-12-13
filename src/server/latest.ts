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

const issue = (agenda: Agenda) => ({ agenda, revision: crypto.randomUUID() })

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
  const cache = yield* Ref.make((yield* store.load).pipe(Option.map(issue)))
  const failure = yield* Ref.make<{
    error: RefreshFailed
    retryAt: number
  } | null>(null)
  const background = yield* FiberHandle.make()
  // Serialize completions and publishing a new plan, leaving slow reads outside the lock.
  const lock = yield* Semaphore.make(1)

  const publish = Effect.fnUntraced(function* publish(
    plan: ReturnType<typeof issue>
  ) {
    yield* Ref.set(cache, Option.some(plan))
    yield* Ref.set(failure, null)
    yield* store.save(plan.agenda)
  })

  const recordFailure = Effect.fnUntraced(function* recordFailure(
    cause: RefreshFailed
  ) {
    const now = yield* Clock.currentTimeMillis
    yield* Ref.set(failure, { error: cause, retryAt: now + FRESH_MILLIS })
  })

  const read = (saved: Option.Option<Agenda>) =>
    refresh(saved).pipe(
      Effect.timeoutOrElse({
        duration: REQUEST_TIMEOUT,
        orElse: () =>
          Effect.fail(
            new RefreshFailed({ message: 'Agenda refresh timed out' })
          ),
      })
    )

  const first = lock.withPermit(
    Effect.gen(function* first() {
      const current = yield* Ref.get(cache)
      if (Option.isSome(current)) {
        return current.value
      }
      const failed = yield* Ref.get(failure)
      if (failed && (yield* Clock.currentTimeMillis) < failed.retryAt) {
        return yield* failed.error
      }
      return yield* read(Option.none()).pipe(
        Effect.map(issue),
        Effect.tapError(recordFailure),
        Effect.tap(publish)
      )
    })
  )

  const refreshInBackground = Effect.gen(function* refreshInBackground() {
    const saved = yield* Ref.get(cache)
    const result = yield* Effect.result(
      read(saved.pipe(Option.map((plan) => plan.agenda)))
    )
    yield* lock.withPermit(
      Effect.gen(function* commitRefresh() {
        // A completion can replace the snapshot while the read waits for this lock.
        if ((yield* Ref.get(cache)) !== saved) {
          return
        }
        if (result._tag === 'Failure') {
          yield* recordFailure(result.failure)
          return
        }
        yield* publish(issue(result.success))
      })
    )
  })

  const get: Effect.Effect<Latest, RefreshFailed> = Effect.gen(function* get() {
    const current = yield* Ref.get(cache)
    if (Option.isNone(current)) {
      return { ...(yield* first), refreshing: false, problem: null }
    }
    const now = yield* Clock.currentTimeMillis
    const old =
      current.value.agenda.signal === 'PENDING' ||
      now - DateTime.toEpochMillis(current.value.agenda.now) > FRESH_MILLIS
    const failed = yield* Ref.get(failure)
    if (old && (!failed || now >= failed.retryAt)) {
      yield* FiberHandle.run(background, refreshInBackground, {
        onlyIfMissing: true,
        startImmediately: false,
      })
    }
    return {
      ...current.value,
      refreshing: Option.isSome(yield* FiberHandle.get(background)),
      problem: failed?.error.message ?? null,
    }
  })
  const complete = Effect.fn('LatestAgenda.complete')(
    function* complete({ id, revision }: CompleteTaskRequest) {
      const current = yield* Ref.get(cache)
      const plan = Option.getOrUndefined(current)
      const agenda = plan?.agenda
      const block = agenda?.blocks.find((b) => b.id === id)
      if (!agenda || !block || plan?.revision !== revision) {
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
        revision: plan.revision,
        agenda: {
          ...agenda,
          blocks: agenda.blocks.filter((b) => b.id !== id),
          signal: 'PENDING',
          headline: 'Waiting for an updated plan.',
        },
      })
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
