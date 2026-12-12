// @effect-diagnostics experimentalApiUsage:off unstableApiUsage:off
import { ConfigProvider, Effect, Schema } from 'effect'
import { FetchHttpClient } from 'effect/http'
import { describe, expect, it } from 'vitest'

import { id } from '#domain/fixtures.ts'
import { Executor } from '#services/executor.ts'
import { ServerServices } from '#services/live.ts'
import { TaskCompletion } from '#services/tasks.ts'

const target = {
  id: id('test'),
  title: 'Test',
  proof: { occurrence: null, evidence: 'private', conditional: true },
} as const
const prompt = {
  kind: 'form',
  address: 'tools.swiss.org.swiss.omnifocus_complete_scheduled_task',
  args: { id: target.id, completionToken: target.proof.evidence },
  requestedSchema: { type: 'object', properties: {} },
  message: 'private',
  instructions: 'private',
}
const waiting = {
  status: 'waiting_for_interaction',
  executionId: 'paused',
  interaction: prompt,
}

const rpcRequest = Schema.decodeUnknownSync(
  Schema.Struct({
    method: Schema.String,
    id: Schema.optionalKey(Schema.Finite),
    params: Schema.optionalKey(Schema.Unknown),
  })
)
const toolRequest = Schema.decodeUnknownSync(
  Schema.Struct({ name: Schema.String, arguments: Schema.Unknown })
)

const exercise = async (answers: unknown[], read = false) => {
  const calls: unknown[] = []
  const fetch: typeof globalThis.fetch = Object.assign(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = new Request(input, init)
      if (req.method === 'DELETE') {
        return new Response(null, { status: 204 })
      }
      const rpc = rpcRequest(await req.json())
      const reply = (result: unknown) =>
        Response.json({ jsonrpc: '2.0', id: rpc.id, result })
      switch (rpc.method) {
        case 'initialize': {
          return reply({
            protocolVersion: '2025-06-18',
            capabilities: { tools: {} },
            serverInfo: { name: 'executor', version: '1' },
          })
        }
        case 'notifications/initialized': {
          return new Response(null, { status: 202 })
        }
        case 'tools/list': {
          return reply({
            tools: ['execute', 'resume'].map((name) => ({
              name,
              inputSchema: { type: 'object' },
            })),
          })
        }
        case 'tools/call': {
          const params = toolRequest(rpc.params)
          calls.push(params.name === 'execute' ? 'execute' : params)
          return reply({ content: [], structuredContent: answers.shift() })
        }
        default: {
          throw new Error(rpc.method)
        }
      }
    },
    { preconnect: () => {} }
  )
  const op = Effect.gen(function* operation() {
    if (read) {
      return yield* Executor.use((e) => e.run('return 1', Schema.Finite)).pipe(
        Effect.provide(Executor.layer)
      )
    }
    return yield* TaskCompletion.use((writer) => writer.complete(target)).pipe(
      Effect.provide(ServerServices)
    )
  })
  const result = await Effect.runPromise(
    op.pipe(
      Effect.result,
      Effect.provideService(FetchHttpClient.Fetch, fetch),
      Effect.provide(
        ConfigProvider.layer(
          ConfigProvider.fromUnknown({
            EXECUTOR_TOKEN: 'test',
            EXECUTOR_URL: 'http://127.0.0.1:1/mcp',
          })
        )
      )
    )
  )
  return { result, calls }
}

describe('Executor interaction handling', () => {
  it('recognizes a pause without a result and never approves a read', async () => {
    const { result, calls } = await exercise([waiting], true)
    expect(calls).toStrictEqual(['execute'])
    expect(result).toMatchObject({
      _tag: 'Failure',
      failure: { message: 'Executor requires approval' },
    })
  })

  it.each([
    { address: 'tools.other' },
    { args: { ...prompt.args, id: 'other' } },
    { args: { ...prompt.args, completionToken: 'later occurrence' } },
    { args: { ...prompt.args, skip: true } },
    {
      requestedSchema: {
        type: 'object',
        properties: { reason: { type: 'string' } },
      },
    },
    { kind: 'url' },
  ])(
    'does not accept a different interaction or expose its details (%#)',
    async (change) => {
      const { result, calls } = await exercise([
        { ...waiting, interaction: { ...prompt, ...change } },
      ])
      expect(result).toMatchObject({
        _tag: 'Failure',
        failure: { _tag: 'CompletionApprovalRequired' },
      })
      expect(JSON.stringify(result)).not.toContain('private')
      expect(calls).toStrictEqual(['execute'])
    }
  )

  it('resumes only the matching paused command, once and without saving permission', async () => {
    const { result, calls } = await exercise([
      waiting,
      { status: 'completed', result: { id: target.id, outcome: 'completed' } },
    ])
    expect(calls).toStrictEqual([
      'execute',
      {
        name: 'resume',
        arguments: {
          executionId: waiting.executionId,
          action: 'accept',
          content: '{}',
        },
      },
    ])
    expect(result._tag).toBe('Success')
  })

  it.each([
    [
      { status: 'completed', result: { id: 'other', outcome: 'completed' } },
      'CompletionUnconfirmed',
    ],
    [
      { status: 'completed', result: { id: 'test', outcome: 'changed' } },
      'UnverifiedOccurrence',
    ],
    [waiting, 'CompletionApprovalRequired'],
    [null, 'CompletionUnconfirmed'],
  ] as const)(
    'checks the resumed result without replaying the command (%#)',
    async (reply, tag) => {
      const { result, calls } = await exercise([waiting, reply])
      expect(calls).toHaveLength(2)
      expect(calls[1]).toMatchObject({ name: 'resume' })
      expect(result).toMatchObject({ _tag: 'Failure', failure: { _tag: tag } })
    }
  )

  it('accepts an immediate completion receipt', async () => {
    const { result, calls } = await exercise([
      { status: 'completed', result: { id: 'test', outcome: 'completed' } },
    ])
    expect(calls).toStrictEqual(['execute'])
    expect(result._tag).toBe('Success')
  })
})
