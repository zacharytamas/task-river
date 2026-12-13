import { ConfigProvider, Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { span } from '#domain/fixtures.ts'
import { Calendar } from '#services/calendar.ts'
import { ServerServices } from '#services/live.ts'
import { TaskSource } from '#services/tasks.ts'

describe('live readers', () => {
  it.each([
    { config: {}, expected: 'Set EXECUTOR_TOKEN' },
    {
      config: {
        EXECUTOR_TOKEN: 'private',
        EXECUTOR_URL: 'https://private.invalid',
      },
      expected: 'EXECUTOR_URL must be a loopback address',
    },
    {
      config: { EXECUTOR_TOKEN: 'private', EXECUTOR_URL: 'private' },
      expected: 'EXECUTOR_URL must be a loopback address',
    },
  ])(
    'reports safe Executor setup guidance for both readers (%#)',
    async ({ config, expected }) => {
      const errors = await Effect.runPromise(
        Effect.gen(function* read() {
          const tasks = yield* TaskSource
          const calendar = yield* Calendar
          return [
            yield* Effect.flip(tasks.read),
            yield* Effect.flip(
              calendar.read(span('2026-12-14T00:00', '2026-12-21T00:00'))
            ),
          ]
        }).pipe(
          Effect.provide([
            ServerServices,
            ConfigProvider.layer(ConfigProvider.fromUnknown(config)),
          ])
        )
      )
      for (const error of errors) {
        expect(error.message).toContain(expected)
        expect(error.message).not.toContain('private')
      }
    }
  )
})
