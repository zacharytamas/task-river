// Executor speaks MCP, and Effect's MCP client and fetch layer are still marked experimental and unstable.
// @effect-diagnostics experimentalApiUsage:off unstableApiUsage:off
import { isDeepStrictEqual } from 'node:util'

import { Config, Context, Effect, Layer, Redacted, Schema } from 'effect'
import { McpClient, McpProtocol } from 'effect/ai'
import type { McpSchema } from 'effect/ai'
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
      'Executor requires approval',
      'Unexpected Executor result',
    ]),
    cause: Schema.optional(Schema.Defect()),
  }
) {}

export const executorReadMessage = (cause: unknown) =>
  cause instanceof ExecutorError
    ? cause.message
    : 'Could not connect to Executor. Check that it is running and verify EXECUTOR_URL.'

// Executor pauses before the Swiss command runs. There is no result to decode yet.
const Execution = Schema.Union([
  Schema.Struct({
    status: Schema.Literal('completed'),
    result: Schema.Unknown,
  }),
  Schema.Struct({
    status: Schema.Literal('waiting_for_interaction'),
    executionId: Schema.NonEmptyString,
    interaction: Schema.Unknown,
  }),
])

interface ApprovedCall {
  readonly address: string
  readonly args: Readonly<Record<string, string>>
}

// The user already chose this operation. A prompt asking for any additional
// input or different arguments requires another decision.
const matchesApproval = (interaction: unknown, approved: ApprovedCall) => {
  if (
    !Schema.is(
      Schema.Struct({ message: Schema.String, instructions: Schema.String })
    )(interaction)
  ) {
    return false
  }
  const {
    message: _message,
    instructions: _instructions,
    ...form
  } = interaction
  return isDeepStrictEqual(form, {
    kind: 'form',
    address: approved.address,
    args: approved.args,
    requestedSchema: { type: 'object', properties: {} },
  })
}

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
      schema: Schema.Decoder<A>,
      approved?: ApprovedCall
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
      const resume = tools.find((t) => t.name === 'resume')
      const call = (descriptor: McpSchema.Tool, args: Record<string, string>) =>
        client
          .callTool({ tool: descriptor, arguments: args, schema: Execution })
          .pipe(
            Effect.mapError(
              (cause) =>
                new ExecutorError({ message: 'Executor call failed', cause })
            )
          )
      const run = Effect.fn('Executor.run')(function* run<A>(
        script: string,
        schema: Schema.Decoder<A>,
        approved?: ApprovedCall
      ) {
        let execution = yield* call(tool, { code: PRELUDE + script })
        if (
          execution.status === 'waiting_for_interaction' &&
          resume &&
          approved &&
          matchesApproval(execution.interaction, approved)
        ) {
          // Resume this execution exactly once. Never rerun the script or persist the approval.
          execution = yield* call(resume, {
            executionId: execution.executionId,
            action: 'accept',
            content: '{}',
          })
        }
        if (execution.status === 'waiting_for_interaction') {
          return yield* new ExecutorError({
            message: 'Executor requires approval',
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
