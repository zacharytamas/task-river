import { DateTime, Effect, Layer } from 'effect'
import { describe, expect, it } from 'vitest'

import { id, MONDAY_8AM } from '#domain/fixtures.ts'
import { fakeExecutor, scriptedExecutor } from '#services/fixtures.ts'
import { OmniFocus } from '#services/omnifocus.ts'

const task = (name: string) => ({
  id: name,
  name,
  kind: 'action',
  estimatedMinutes: null,
  effectiveDeferDate: null,
  effectiveDueDate: null,
  predecessorIds: [],
  availability: { blocked: false, reasons: [] },
})

const readWith = (result: unknown) =>
  Effect.gen(function* read() {
    const omnifocus = yield* OmniFocus
    return yield* omnifocus.read
  }).pipe(
    Effect.provide(OmniFocus.layer.pipe(Layer.provide(fakeExecutor(result))))
  )

describe(OmniFocus, () => {
  it('returns the backlog with its evening-only actions', async () => {
    const backlog = await Effect.runPromise(
      readWith({
        snapshot: { tasks: [task('a'), task('b')] },
        evening: { tasks: [{ id: 'b' }], omitted: 0 },
      })
    )
    expect(backlog.actions.map((a) => a.id)).toStrictEqual(['a', 'b'])
    expect([...backlog.evening]).toStrictEqual(['b'])
  })

  it('refuses an evening list that left matches out', async () => {
    const error = await Effect.runPromise(
      readWith({
        snapshot: { tasks: [task('a')] },
        evening: { tasks: [], omitted: 2 },
      }).pipe(Effect.flip)
    )
    expect(error.message).toContain('Expected 0')
  })
})

const block = {
  id: id('bank'),
  title: 'Call "the bank"',
  start: MONDAY_8AM,
  end: DateTime.add(MONDAY_8AM, { minutes: 15 }),
  estimated: true,
  placement: 'Scheduled',
  effectiveDeferDate: MONDAY_8AM,
  // A plan saved before the due-date fallback was removed.
  effectiveDueDate: MONDAY_8AM,
} as const

const completeWith = (current: unknown, result: unknown, scripts: string[]) =>
  OmniFocus.use((omni) => omni.complete(block)).pipe(
    Effect.provide(
      OmniFocus.layer.pipe(
        Layer.provide(
          scriptedExecutor((script) => {
            scripts.push(script)
            return scripts.length === 1 ? current : result
          })
        )
      )
    )
  )

describe('completing in OmniFocus', () => {
  const completed = {
    results: [{ id: 'bank', completed: { id: 'done', status: 'Completed' } }],
  }
  const repeat = { rule: 'FREQ=DAILY' }
  const ordinary = { repeat: null, deferDate: null, dueDate: null }

  it('sends only the selected id with its own defer date, never an inherited date', async () => {
    const scripts: string[] = []
    await Effect.runPromise(completeWith(ordinary, completed, scripts))
    expect(scripts).toHaveLength(2)
    expect(scripts[0]).toContain(JSON.stringify({ text: block.title }))
    expect(scripts[0]).toContain('t.id === "bank"')
    expect(scripts[1]).toBe(
      'return unpack(await tools.swiss.org.swiss.omnifocus_complete_tasks({"tasks":[{"id":"bank","deferDate":null}]}))'
    )
  })

  const date = DateTime.toDateUtc(MONDAY_8AM)
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
  const localMinute = local.toISOString().slice(0, 16).replace('T', ' ')

  it('refuses a repeat with a matching due date but no defer date', async () => {
    const scripts: string[] = []
    const error = await Effect.runPromise(
      Effect.flip(
        completeWith(
          { repeat, dueDate: localMinute, deferDate: null },
          completed,
          scripts
        )
      )
    )
    expect(error._tag).toBe('UnverifiedOccurrence')
    expect(scripts).toHaveLength(1)
  })

  it('guards a repeat with the local date and accepts a new id for the completed copy', async () => {
    const scripts: string[] = []
    const deferDate = localMinute
    await Effect.runPromise(
      completeWith({ repeat, deferDate, dueDate: null }, completed, scripts)
    )
    expect(scripts[1]).toContain(
      JSON.stringify({ tasks: [{ id: 'bank', deferDate }] })
    )
  })

  it.each([
    null,
    { ...ordinary, repeat },
    { ...ordinary, repeat, deferDate: '2026-12-15 08:00' },
  ])(
    'refuses an unverified occurrence before writing (%#)',
    async (current) => {
      const scripts: string[] = []
      const error = await Effect.runPromise(
        Effect.flip(completeWith(current, completed, scripts))
      )
      expect(error._tag).toBe('UnverifiedOccurrence')
      expect(scripts).toHaveLength(1)
    }
  )

  it('rejects a success for a different task without retrying', async () => {
    const scripts: string[] = []
    const result = {
      results: [{ id: 'other', completed: { status: 'Completed' } }],
    }
    const error = await Effect.runPromise(
      Effect.flip(completeWith(ordinary, result, scripts))
    )
    expect(error._tag).toBe('ExecutorError')
    expect(scripts).toHaveLength(2)
  })
})
