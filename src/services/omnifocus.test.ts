import { Effect, Layer } from 'effect'
import { describe, expect, it } from 'vitest'

import { fakeExecutor } from '#services/fixtures.ts'
import { OmniFocus } from '#services/omnifocus.ts'

const task = (id: string) => ({
  id,
  name: id,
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
