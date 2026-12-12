/** A stand-in Executor that decodes a canned script result, for service tests. */
import { Effect, Layer, Schema } from 'effect'

import { Executor, ExecutorError } from '#services/executor.ts'

export const fakeExecutor = (result: unknown) =>
  Layer.succeed(Executor)(
    Executor.of({
      run: (_script, schema) =>
        Schema.decodeUnknownEffect(schema)(result).pipe(
          Effect.mapError(
            (cause) => new ExecutorError({ message: cause.message, cause })
          )
        ),
    })
  )
