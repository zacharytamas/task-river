/** A stand-in Executor that decodes a canned script result, for service tests. */
import { Effect, Layer, Schema } from 'effect'

import { Executor, ExecutorError } from '#services/executor.ts'

export const scriptedExecutor = (reply: (script: string) => unknown) =>
  Layer.succeed(Executor)(
    Executor.of({
      run: (script, schema) =>
        Effect.suspend(() =>
          Schema.decodeUnknownEffect(schema)(reply(script))
        ).pipe(
          Effect.mapError(
            (cause) =>
              new ExecutorError({
                message: 'Unexpected Executor result',
                cause,
              })
          )
        ),
    })
  )

export const fakeExecutor = (result: unknown) => scriptedExecutor(() => result)
