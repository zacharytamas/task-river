import { DateTime, Deferred, Effect, Fiber, Option, Ref } from 'effect'
import type { Scope } from 'effect'
import { TestClock } from 'effect/testing'
import { describe, expect, it, vi } from 'vitest'

import type { Agenda } from '#agenda.ts'
import { id, MONDAY_8AM } from '#domain/fixtures.ts'
import { FRESH_MILLIS, makeLatest, RefreshFailed } from '#server/latest.ts'
import type { PlanStore } from '#services/plan-store.ts'
import { CompletionUnconfirmed, UnverifiedOccurrence } from '#services/tasks.ts'
import type { TaskCompletion } from '#services/tasks.ts'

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

const storeWith = (agenda?: Agenda) => ({
  scope: 'test',
  load: Effect.succeed(Option.fromNullishOr(agenda)),
  save: vi.fn<PlanStore['Service']['save']>(() => Effect.void),
})

const readOnly = (
  refresh: Effect.Effect<Agenda, RefreshFailed>,
  saved?: Agenda
) =>
  makeLatest(
    () => refresh,
    storeWith(saved),
    () => Effect.die('unexpected completion')
  )

describe('the latest plan', () => {
  it('waits for the first read when nothing is saved', async () => {
    const result = await run(
      Effect.gen(function* firstRead() {
        const fake = yield* fakeRead
        yield* Deferred.succeed(fake.release, 'ok')
        const { get } = yield* readOnly(fake.read)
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
        const { get } = yield* readOnly(fake.read, saved)
        yield* later(FRESH_MILLIS)
        return { latest: yield* get, calls: yield* Ref.get(fake.calls) }
      })
    )
    expect(result.latest).toStrictEqual({
      agenda: agendaAt(MONDAY_8AM, 'saved'),
      revision: expect.any(String),
      scope: expect.any(String),
      refreshing: false,
      problem: null,
    })
    expect(result.calls).toBe(0)
  })

  it('serves an old plan at once and replaces it when the read finishes', async () => {
    const result = await run(
      Effect.gen(function* old() {
        const fake = yield* fakeRead
        const { get } = yield* readOnly(
          fake.read,
          agendaAt(MONDAY_8AM, 'saved')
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
        const { get } = yield* readOnly(
          fake.read,
          agendaAt(MONDAY_8AM, 'saved')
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
      revision: expect.any(String),
      scope: expect.any(String),
      refreshing: false,
      problem: 'Executor is down',
    })
    expect([result.callsSoon, result.callsLater]).toStrictEqual([1, 2])
  })

  it('shares a cold-start failure with queued callers and backs off from the failure time', async () => {
    const result = await run(
      Effect.gen(function* outage() {
        const fake = yield* fakeRead
        const { get } = yield* readOnly(fake.read)
        const requests = yield* Effect.forkChild(
          Effect.all([Effect.flip(get), Effect.flip(get)], {
            concurrency: 'unbounded',
          })
        )
        yield* later(10_000)
        yield* Deferred.succeed(fake.release, 'fail')
        const failures = yield* Fiber.join(requests)
        yield* later(FRESH_MILLIS - 1)
        yield* Effect.flip(get)
        const before = yield* Ref.get(fake.calls)
        yield* later(2)
        yield* Effect.flip(get)
        return { failures, before, after: yield* Ref.get(fake.calls) }
      })
    )
    expect(result.failures.map((e) => e.message)).toStrictEqual([
      'Executor is down',
      'Executor is down',
    ])
    expect([result.before, result.after]).toStrictEqual([1, 2])
  })

  it('keeps refreshing during a slow save without delaying the next eligible read', async () => {
    const result = await run(
      Effect.gen(function* slowSave() {
        const gate = yield* Deferred.make<undefined>()
        const store = {
          scope: 'test',
          load: Effect.succeedSome(agendaAt(MONDAY_8AM, 'saved')),
          save: () => Deferred.await(gate),
        }
        const fake = yield* fakeRead
        yield* Deferred.succeed(fake.release, 'ok')
        const { get } = yield* makeLatest(
          () => fake.read,
          store,
          () => Effect.die('unexpected write')
        )
        yield* later(FRESH_MILLIS + 1)
        yield* get
        yield* Deferred.await(fake.done)
        yield* later(FRESH_MILLIS + 1)
        const during = yield* get
        const callsDuring = yield* Ref.get(fake.calls)
        yield* Deferred.succeed(gate, undefined)
        yield* later(0)
        const after = yield* get
        yield* later(0)
        return {
          during,
          after,
          callsDuring,
          callsAfter: yield* Ref.get(fake.calls),
        }
      })
    )
    expect(result.during.refreshing).toBeTruthy()
    expect(result.after.refreshing).toBeTruthy()
    expect([result.callsDuring, result.callsAfter]).toStrictEqual([1, 2])
  })

  it('fails the first read when nothing is saved and the read fails', async () => {
    const error = await run(
      Effect.gen(function* firstFails() {
        const fake = yield* fakeRead
        yield* Deferred.succeed(fake.release, 'fail')
        const { get } = yield* readOnly(fake.read)
        return yield* Effect.flip(get)
      })
    )
    expect(error.message).toBe('Executor is down')
  })
})

describe('completing a planned action', () => {
  const block = {
    id: id('bank'),
    title: 'Call the bank',
    start: MONDAY_8AM,
    end: DateTime.add(MONDAY_8AM, { minutes: 5 }),
    estimated: true,
    placement: 'Active',
  } as const
  const saved = {
    ...agendaAt(MONDAY_8AM, 'saved'),
    blocks: [block],
  }

  const guardedPlan = (evidence: string) => ({
    ...saved,
    blocks: [
      {
        ...block,
        proof: { conditional: true as const, occurrence: null, evidence },
      },
    ],
  })

  it('keeps an external-only link even when the row has a revision', async () => {
    const external = { label: 'Provider', href: 'provider:///task/bank' }
    const row = await run(
      Effect.gen(function* readExternal() {
        const { get } = yield* makeLatest(
          () => Effect.succeed(guardedPlan('private')),
          storeWith(),
          () => Effect.die('unexpected completion'),
          () => ({ external })
        )
        return (yield* get).agenda.blocks[0]
      })
    )
    expect(row).toMatchObject({
      external,
      completionRevision: expect.any(String),
    })
    expect(row).not.toHaveProperty('sourceLink')
  })

  it('accepts a tap through unrelated refreshes, then retires it after completion even for identical evidence', async () => {
    const write = vi.fn<TaskCompletion['Service']['complete']>(
      () => Effect.void
    )
    const result = await run(
      Effect.gen(function* tap() {
        const same = guardedPlan('private')
        const { get, complete } = yield* makeLatest(
          () => Effect.succeed({ ...same, headline: 'changed' }),
          storeWith(same),
          write
        )
        const first = yield* get
        const revision = first.agenda.blocks[0]?.completionRevision
        if (!revision) {
          return yield* Effect.die('Missing row revision')
        }
        yield* later(FRESH_MILLIS + 1)
        yield* get
        yield* later(0)
        const second = yield* get
        const request = { id: block.id, revision }
        yield* complete(request)
        yield* later(0)
        const third = yield* get
        return {
          first,
          second,
          third,
          replay: yield* Effect.flip(complete(request)),
        }
      })
    )
    expect(result.first.revision).not.toBe(result.second.revision)
    expect(result.second.agenda.blocks[0]?.completionRevision).toBe(
      result.first.agenda.blocks[0]?.completionRevision
    )
    expect(result.third.agenda.blocks[0]?.completionRevision).not.toBe(
      result.first.agenda.blocks[0]?.completionRevision
    )
    expect(result.replay._tag).toBe('StaleTask')
    expect(write).toHaveBeenCalledOnce()
  })

  it.each([new UnverifiedOccurrence(), new CompletionUnconfirmed({})])(
    'reconciles %s with a fresh read and never forwards the old button to a successor',
    async (problem) => {
      const write = vi.fn<TaskCompletion['Service']['complete']>(() =>
        Effect.fail(problem)
      )
      const refresh = vi.fn<() => Effect.Effect<Agenda>>(() =>
        Effect.succeed(guardedPlan('successor'))
      )
      const outcome = await run(
        Effect.gen(function* reconcile() {
          const { get, complete } = yield* makeLatest(
            refresh,
            storeWith(guardedPlan('initial')),
            write
          )
          const revision = (yield* get).agenda.blocks[0]?.completionRevision
          if (!revision) {
            return yield* Effect.die('Missing row revision')
          }
          const request = { id: block.id, revision }
          const failure = yield* Effect.flip(complete(request))
          yield* later(0)
          return { failure, replay: yield* Effect.flip(complete(request)) }
        })
      )
      expect(outcome.failure).toBe(problem)
      expect(outcome.replay._tag).toBe('StaleTask')
      expect(write).toHaveBeenCalledOnce()
      expect(refresh).toHaveBeenCalledOnce()
    }
  )

  it('rejects replay after a same-ID rollover at the same instant', async () => {
    const write = vi.fn<TaskCompletion['Service']['complete']>(
      () => Effect.void
    )
    const next = { ...saved, headline: 'next occurrence' }
    const result = await run(
      Effect.gen(function* replay() {
        const { get, complete } = yield* makeLatest(
          () => Effect.succeed(next),
          storeWith(saved),
          write
        )
        const input = { id: block.id, revision: (yield* get).revision }
        yield* complete(input)
        yield* later(0)
        const latest = yield* get
        return { latest, replay: yield* Effect.result(complete(input)) }
      })
    )
    expect(result.latest.agenda.headline).toBe('next occurrence')
    expect(write).toHaveBeenCalledOnce()
    expect(result.replay).toMatchObject({
      _tag: 'Failure',
      failure: { _tag: 'StaleTask' },
    })
  })

  it('serializes duplicate clicks and refreshes even a fresh plan', async () => {
    const write = vi.fn<TaskCompletion['Service']['complete']>(
      () => Effect.void
    )
    const store = storeWith(saved)
    const next = { ...agendaAt(block.end, 'next occurrence'), blocks: [block] }
    const result = await run(
      Effect.gen(function* finish() {
        const { get, complete } = yield* makeLatest(
          () => Effect.succeed(next),
          store,
          write
        )
        const input = { id: block.id, revision: (yield* get).revision }
        const unknown = yield* Effect.flip(
          complete({ ...input, id: id('other') })
        )
        const outcomes = yield* Effect.all([complete(input), complete(input)], {
          concurrency: 'unbounded',
          mode: 'result',
        })
        yield* Effect.yieldNow
        return { unknown, outcomes, latest: yield* get }
      })
    )
    expect(result.unknown._tag).toBe('StaleTask')
    expect(result.outcomes.map((r) => r._tag).toSorted()).toStrictEqual([
      'Failure',
      'Success',
    ])
    expect(write).toHaveBeenCalledExactlyOnceWith(block)
    expect(store.save).toHaveBeenLastCalledWith(next)
    expect(result.latest.agenda).toStrictEqual(next)
  })

  it('keeps the completion when the subsequent read fails and retries only the read', async () => {
    const write = vi.fn<TaskCompletion['Service']['complete']>(
      () => Effect.void
    )
    const result = await run(
      Effect.gen(function* failedRead() {
        const fake = yield* fakeRead
        yield* Deferred.succeed(fake.release, 'fail')
        const { get, complete } = yield* makeLatest(
          () => fake.read,
          storeWith(saved),
          write
        )
        const input = { id: block.id, revision: (yield* get).revision }
        yield* complete(input)
        yield* Deferred.await(fake.done)
        yield* Effect.yieldNow
        const latest = yield* get
        const duplicate = yield* Effect.flip(complete(input))
        yield* later(FRESH_MILLIS + 1)
        yield* get
        yield* Effect.yieldNow
        return { latest, duplicate, reads: yield* Ref.get(fake.calls) }
      })
    )
    expect(result.latest.agenda.blocks).toStrictEqual([])
    expect(result.latest.problem).toBe('Executor is down')
    expect(result.duplicate._tag).toBe('StaleTask')
    expect(result.reads).toBe(2)
    expect(write).toHaveBeenCalledOnce()
  })

  it('restarts with no stale deadline claim and immediately retries a failed refresh', async () => {
    const result = await run(
      Effect.gen(function* restart() {
        const disk = yield* Ref.make<Agenda>({
          ...saved,
          signal: 'SLIPPING',
          headline: 'Call the bank will be late.',
          problems: [
            {
              id: block.id,
              title: block.title,
              reason: 'OutsideWindow',
              schedules: ['Evening'],
            },
          ],
        })
        const store = {
          scope: 'test',
          load: Effect.asSome(Ref.get(disk)),
          save: (plan: Agenda) => Ref.set(disk, plan),
        }
        const fake = yield* fakeRead
        yield* Deferred.succeed(fake.release, 'fail')
        const first = yield* makeLatest(
          () => fake.read,
          store,
          () => Effect.void
        )
        const input = { id: block.id, revision: (yield* first.get).revision }
        yield* first.complete(input)
        yield* Deferred.await(fake.done)
        yield* Effect.yieldNow
        const failed = yield* first.get
        const retry = yield* fakeRead
        const restarted = yield* makeLatest(
          () => retry.read,
          store,
          () => Effect.die('unexpected write')
        )
        const during = yield* restarted.get
        yield* Deferred.succeed(retry.release, 'ok')
        yield* Deferred.await(retry.done)
        yield* Effect.yieldNow
        return { failed, during, after: yield* restarted.get }
      })
    )
    expect(result.failed.problem).toBe('Executor is down')
    expect(result.during).toMatchObject({
      refreshing: true,
      agenda: { signal: 'PENDING', blocks: [] },
    })
    expect(result.during.agenda.problems).toStrictEqual([])
    expect(result.during.agenda.headline).not.toContain(block.title)
    expect(result.after.agenda.signal).toBe('ROOM')
  })

  it('discards a pre-completion result queued to publish while the write holds the lock', async () => {
    const store = storeWith(saved)
    const latest = await run(
      Effect.gen(function* queuedRead() {
        const writing = yield* Deferred.make<undefined>()
        const written = yield* Deferred.make<undefined>()
        const write = () =>
          Deferred.succeed(writing, undefined).pipe(
            Effect.andThen(Deferred.await(written))
          )
        const fake = yield* fakeRead
        const refresh = (current: Option.Option<Agenda>) =>
          Option.getOrThrow(current) === saved
            ? fake.read.pipe(Effect.as(saved))
            : Effect.never
        const { get, complete } = yield* makeLatest(refresh, store, write)
        yield* later(FRESH_MILLIS + 1)
        yield* get
        const input = { id: block.id, revision: (yield* get).revision }
        const completion = yield* Effect.forkChild(complete(input))
        yield* Deferred.await(writing)
        yield* Deferred.succeed(fake.release, 'ok')
        yield* Deferred.await(fake.done)
        yield* later(0)
        yield* Deferred.succeed(written, undefined)
        yield* Fiber.join(completion)
        yield* later(0)
        return yield* get
      })
    )
    expect(latest.agenda).toMatchObject({ signal: 'PENDING', blocks: [] })
    expect(latest.agenda).not.toHaveProperty('releasedUntil')
    expect(store.save).toHaveBeenCalledExactlyOnceWith({
      ...latest.agenda,
      releasedUntil: block.end,
    })
  })

  it('lets another task finish during a stalled read and discards the superseded read', async () => {
    const write = vi.fn<TaskCompletion['Service']['complete']>(
      () => Effect.void
    )
    const other = { ...block, id: id('other') }
    const store = storeWith({ ...saved, blocks: [block, other] })
    const result = await run(
      Effect.gen(function* stalled() {
        const started = yield* Deferred.make<true>()
        const cancelled = yield* Deferred.make<true>()
        const refresh = (current: Option.Option<Agenda>) => {
          const remaining = Option.getOrThrow(current)
          if (remaining.blocks.length === 0) {
            return Effect.never
          }
          return Deferred.succeed(started, true).pipe(
            Effect.andThen(Effect.never),
            Effect.onInterrupt(() => Deferred.succeed(cancelled, true))
          )
        }
        const { complete, get } = yield* makeLatest(refresh, store, write)
        const input = { id: block.id, revision: (yield* get).revision }
        yield* complete(input)
        yield* Deferred.await(started)
        const first = yield* get
        yield* complete({ ...input, id: other.id })
        yield* Deferred.await(cancelled)
        const second = yield* get
        yield* TestClock.adjust('30 seconds')
        return { first, second, failed: yield* get }
      })
    )
    expect(write).toHaveBeenCalledTimes(2)
    expect(result.first).toMatchObject({
      refreshing: true,
      agenda: { blocks: [other] },
    })
    expect(result.second).toMatchObject({
      refreshing: true,
      agenda: { blocks: [] },
    })
    expect(result.failed).toMatchObject({
      refreshing: false,
      problem: 'Agenda refresh timed out',
      agenda: { blocks: [] },
    })
  })

  it('times out an uncertain completion without retrying or removing the block', async () => {
    const write = vi.fn<TaskCompletion['Service']['complete']>(
      () => Effect.never
    )
    const result = await run(
      Effect.gen(function* uncertain() {
        const { complete, get } = yield* makeLatest(
          () => Effect.succeed(saved),
          storeWith(saved),
          write
        )
        const input = { id: block.id, revision: (yield* get).revision }
        const fiber = yield* Effect.forkChild(Effect.flip(complete(input)))
        yield* TestClock.adjust('30 seconds')
        return { error: yield* Fiber.join(fiber), latest: yield* get }
      })
    )
    expect(write).toHaveBeenCalledOnce()
    expect(result.error._tag).toBe('CompletionUnconfirmed')
    expect(result.latest.agenda.blocks).toStrictEqual([block])
  })

  it('leaves the task visible when completion is unconfirmed', async () => {
    const result = await run(
      Effect.gen(function* failedWrite() {
        const { get, complete } = yield* makeLatest(
          () => Effect.succeed(saved),
          storeWith(saved),
          () =>
            Effect.fail(new CompletionUnconfirmed({ cause: 'lost response' }))
        )
        const input = { id: block.id, revision: (yield* get).revision }
        const error = yield* Effect.flip(complete(input))
        return { error, latest: yield* get }
      })
    )
    expect(result.error._tag).toBe('CompletionUnconfirmed')
    expect(result.latest.agenda.blocks).toStrictEqual([block])
  })
})
