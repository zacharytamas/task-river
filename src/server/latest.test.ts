import { DateTime, Deferred, Effect, Option, Ref } from 'effect'
import type { Scope } from 'effect'
import { TestClock } from 'effect/testing'
import { describe, expect, it } from 'vitest'

import type { Agenda } from '#agenda.ts'
import { MONDAY_8AM } from '#domain/fixtures.ts'
import { FRESH_MILLIS, makeLatest, RefreshFailed } from '#server/latest.ts'

const agendaAt = (now: DateTime.Utc, headline: string): Agenda => ({
  now,
  signal: 'ROOM',
  headline,
  events: [],
  blocks: [],
})

/** A read that waits for `release`, then succeeds or fails, and counts its calls. */
const fakeRead = Effect.gen(function* fakeRead() {
  const calls = yield* Ref.make(0)
  const release = yield* Deferred.make<'ok' | 'fail'>()
  const done = yield* Deferred.make<true>()
  const read = Effect.gen(function* read() {
    const n = yield* Ref.updateAndGet(calls, (c) => c + 1)
    const outcome = yield* Deferred.await(release)
    yield* Deferred.succeed(done, true)
    if (outcome === 'fail') {
      return yield* new RefreshFailed({ message: 'Executor is down' })
    }
    return agendaAt(yield* DateTime.now, `read ${n}`)
  })
  return { calls, release, done, read }
})

const run = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>) =>
  Effect.runPromise(
    Effect.gen(function* atMonday() {
      yield* TestClock.setTime(DateTime.toEpochMillis(MONDAY_8AM))
      return yield* effect
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer()))
  )

const later = (millis: number) => TestClock.adjust(millis)

describe('the latest plan', () => {
  it('waits for the first read when nothing is saved', async () => {
    const result = await run(
      Effect.gen(function* firstRead() {
        const fake = yield* fakeRead
        yield* Deferred.succeed(fake.release, 'ok')
        const get = yield* makeLatest(fake.read, Option.none())
        return { latest: yield* get, calls: yield* Ref.get(fake.calls) }
      })
    )
    expect(result.latest.agenda.headline).toBe('read 1')
    expect(result.latest.refreshing).toBeFalsy()
    expect(result.calls).toBe(1)
  })

  it('serves a recent saved plan without reading', async () => {
    const result = await run(
      Effect.gen(function* recent() {
        const fake = yield* fakeRead
        const saved = agendaAt(MONDAY_8AM, 'saved')
        const get = yield* makeLatest(fake.read, Option.some(saved))
        yield* later(FRESH_MILLIS)
        return { latest: yield* get, calls: yield* Ref.get(fake.calls) }
      })
    )
    expect(result.latest).toStrictEqual({
      agenda: agendaAt(MONDAY_8AM, 'saved'),
      refreshing: false,
      problem: null,
    })
    expect(result.calls).toBe(0)
  })

  it('serves an old plan at once and replaces it when the read finishes', async () => {
    const result = await run(
      Effect.gen(function* old() {
        const fake = yield* fakeRead
        const get = yield* makeLatest(
          fake.read,
          Option.some(agendaAt(MONDAY_8AM, 'saved'))
        )
        yield* later(FRESH_MILLIS + 1)
        const during = yield* get
        const again = yield* get
        yield* Deferred.succeed(fake.release, 'ok')
        yield* Deferred.await(fake.done)
        yield* Effect.yieldNow
        const after = yield* get
        return { during, again, after, calls: yield* Ref.get(fake.calls) }
      })
    )
    expect([
      result.during.agenda.headline,
      result.during.refreshing,
    ]).toStrictEqual(['saved', true])
    expect([
      result.again.agenda.headline,
      result.again.refreshing,
    ]).toStrictEqual(['saved', true])
    expect([
      result.after.agenda.headline,
      result.after.refreshing,
    ]).toStrictEqual(['read 1', false])
    expect(result.calls).toBe(1)
  })

  it('reports a failed read and waits before trying again', async () => {
    const result = await run(
      Effect.gen(function* failing() {
        const fake = yield* fakeRead
        const get = yield* makeLatest(
          fake.read,
          Option.some(agendaAt(MONDAY_8AM, 'saved'))
        )
        yield* later(FRESH_MILLIS + 1)
        yield* get
        yield* Deferred.succeed(fake.release, 'fail')
        yield* Deferred.await(fake.done)
        yield* Effect.yieldNow
        const soon = yield* get
        const callsSoon = yield* Ref.get(fake.calls)
        yield* later(FRESH_MILLIS + 1)
        yield* get
        yield* Effect.yieldNow
        return { soon, callsSoon, callsLater: yield* Ref.get(fake.calls) }
      })
    )
    expect(result.soon).toStrictEqual({
      agenda: agendaAt(MONDAY_8AM, 'saved'),
      refreshing: false,
      problem: 'Executor is down',
    })
    expect([result.callsSoon, result.callsLater]).toStrictEqual([1, 2])
  })

  it('fails the first read when nothing is saved and the read fails', async () => {
    const error = await run(
      Effect.gen(function* firstFails() {
        const fake = yield* fakeRead
        yield* Deferred.succeed(fake.release, 'fail')
        const get = yield* makeLatest(fake.read, Option.none())
        return yield* Effect.flip(get)
      })
    )
    expect(error.message).toBe('Executor is down')
  })
})
