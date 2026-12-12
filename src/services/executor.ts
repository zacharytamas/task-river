// Executor speaks MCP, and Effect's MCP client and fetch layer are still marked experimental and unstable.
// @effect-diagnostics experimentalApiUsage:off unstableApiUsage:off
import { Config, Context, Effect, Layer, Redacted, Schema } from 'effect'
import { McpClient, McpProtocol } from 'effect/ai'
import { FetchHttpClient } from 'effect/http'

export class ExecutorError extends Schema.TaggedError<ExecutorError>()(
  'ExecutorError',
  {
    // Only these messages reach the agenda. Upstream details belong in cause.
    message: Schema.Literals([
      'Set EXECUTOR_TOKEN through your local secret provider',
      'EXECUTOR_URL must be a loopback address',
      'Executor offers no execute tool',
      'Executor call failed',
      'Executor did not complete the script',
      'Unexpected Executor result',
    ]),
    cause: Schema.optional(Schema.Defect()),
  }
) {}

export const executorReadMessage = (cause: unknown) =>
  cause instanceof ExecutorError
    ? cause.message
    : 'Could not connect to Executor. Check that it is running and verify EXECUTOR_URL.'

/** Executor's `execute` tool reports how the script ended next to its return value. */
const Execution = Schema.Struct({
  status: Schema.String,
  result: Schema.Unknown,
})

/**
 * Prepended to every script. A failed or errored tool call throws, so a
 * partial read never looks like an empty one.
 */
const PRELUDE = `const unpack = (r) => {
  if (!r.ok) throw new Error('Upstream call failed: ' + r.error.message)
  if (r.data.isError) throw new Error('Upstream tool reported an error')
  return r.data.structuredContent ?? JSON.parse(r.data.content[0].text)
}
`

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]'])

/** The MCP connection to Executor on this Mac, configured from the environment. */
const mcp = Layer.unwrap(
  Effect.gen(function* mcp() {
    const token = yield* Config.Redacted('EXECUTOR_TOKEN').pipe(
      Effect.mapError(
        () =>
          new ExecutorError({
            message: 'Set EXECUTOR_TOKEN through your local secret provider',
          })
      )
    )
    const url = yield* Config.String('EXECUTOR_URL').pipe(
      Config.withDefault('http://127.0.0.1:4789/mcp')
    )
    // The bearer token may only go to this machine.
    const endpoint = URL.parse(url)
    if (!endpoint || !LOOPBACK.has(endpoint.hostname)) {
      return yield* new ExecutorError({
        message: 'EXECUTOR_URL must be a loopback address',
      })
    }
    return McpClient.layerHttp({
      name: 'task-river',
      version: '0.1.0',
      url,
      protocol: McpProtocol.v2025_06_18,
      headers: { authorization: `Bearer ${Redacted.value(token)}` },
    })
  })
).pipe(
  Layer.provide(FetchHttpClient.layer),
  Layer.provide(
    Layer.succeed(FetchHttpClient.RequestInit)({ redirect: 'error' })
  )
)

export class Executor extends Context.Service<
  Executor,
  {
    /** Runs `script` in Executor and decodes what it returns. */
    readonly run: <A>(
      script: string,
      schema: Schema.Decoder<A>
    ) => Effect.Effect<A, ExecutorError>
  }
>()('task-river/services/Executor') {
  static readonly layer = Layer.effect(
    Executor,
    Effect.gen(function* layer() {
      const client = yield* McpClient.McpClient
      const tools = yield* client.listTools()
      const tool = tools.find((t) => t.name === 'execute')
      if (tool === undefined) {
        return yield* new ExecutorError({
          message: 'Executor offers no execute tool',
        })
      }
      const run = Effect.fn('Executor.run')(function* run<A>(
        script: string,
        schema: Schema.Decoder<A>
      ) {
        const execution = yield* client
          .callTool({
            tool,
            arguments: { code: PRELUDE + script },
            schema: Execution,
          })
          .pipe(
            Effect.mapError(
              (cause) =>
                new ExecutorError({ message: 'Executor call failed', cause })
            )
          )
        if (execution.status !== 'completed') {
          return yield* new ExecutorError({
            message: 'Executor did not complete the script',
            cause: execution.status,
          })
        }
        return yield* Schema.decodeUnknownEffect(schema)(execution.result).pipe(
          Effect.mapError(
            (cause) =>
              new ExecutorError({
                message: 'Unexpected Executor result',
                cause,
              })
          )
        )
      })
      return Executor.of({ run })
    })
  ).pipe(Layer.provide(mcp))
}
