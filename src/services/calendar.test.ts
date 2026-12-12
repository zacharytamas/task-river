import { Effect, Layer } from 'effect'
import { describe, expect, it } from 'vitest'

import { span } from '#domain/fixtures.ts'
import { Calendar } from '#services/calendar.ts'
import { fakeExecutor } from '#services/fixtures.ts'

const event = (id: string) => ({
  id,
  title: id,
  isAllDay: false,
  start: '2026-12-14T10:00:00',
  duration: 'PT30M',
  timeZone: 'America/New_York',
})

const readWith = (result: unknown) =>
  Effect.gen(function* read() {
    const calendar = yield* Calendar
    return yield* calendar.read(span('2026-12-14T00:00', '2026-12-21T00:00'))
  }).pipe(
    Effect.provide(Calendar.layer.pipe(Layer.provide(fakeExecutor(result))))
  )

describe(Calendar, () => {
  it('returns the events in range', async () => {
    const events = await Effect.runPromise(
      readWith({ items: [event('e1'), event('e2')] })
    )
    expect(events.map((e) => e.id)).toStrictEqual(['e1', 'e2'])
  })

  it('refuses a result that may have been cut short', async () => {
    const items = Array.from({ length: 500 }, (_, i) => event(`e${i}`))
    const error = await Effect.runPromise(readWith({ items }).pipe(Effect.flip))
    expect(error.message).toBe(
      'Fastmail returned 500 events, so the read may be incomplete'
    )
  })
})
