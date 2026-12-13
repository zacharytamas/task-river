// Effect's HTTP modules are still marked unstable.
// @effect-diagnostics unstableApiUsage:off
import { Effect, Layer, Schema } from 'effect'
import { HttpRouter } from 'effect/http'
import { describe, expect, it, vi } from 'vitest'

import { Latest } from '#agenda.ts'
import { MONDAY_8AM } from '#domain/fixtures.ts'
import { Api } from '#server/api.ts'
import { LatestAgenda, RefreshFailed, StaleTask } from '#server/latest.ts'
import {
  CompletionApprovalRequired,
  CompletionUnconfirmed,
  UnverifiedOccurrence,
} from '#services/tasks.ts'

const latest: Latest = {
  agenda: {
    now: MONDAY_8AM,
    signal: 'ROOM',
    headline: 'ROOM: saved',
    events: [],
    blocks: [],
  },
  scope: 'test',
  revision: 'one',
  refreshing: true,
  problem: null,
}

const request = async (
  get: LatestAgenda['Service']['get'],
  complete: LatestAgenda['Service']['complete'] = () => Effect.void,
  req = new Request('http://localhost/api/agenda')
) => {
  const { handler, dispose } = HttpRouter.toWebHandler(
    Api.pipe(Layer.provide(Layer.succeed(LatestAgenda, { get, complete }))),
    { disableLogger: true }
  )
  const response = await handler(req)
  const body = await response.text()
  await dispose()
  return { status: response.status, body }
}

describe('the agenda API', () => {
  it('answers with the latest plan as JSON', async () => {
    const { status, body } = await request(Effect.succeed(latest))
    expect(status).toBe(200)
    expect(
      Schema.decodeSync(Schema.fromJsonString(Schema.toCodecJson(Latest)))(body)
    ).toStrictEqual(latest)
  })

  it('says why when there is no plan to show', async () => {
    const { status, body } = await request(
      Effect.fail(new RefreshFailed({ message: 'Set EXECUTOR_TOKEN' }))
    )
    expect([status, body]).toStrictEqual([502, 'Set EXECUTOR_TOKEN'])
  })
})

const post = (body: string, type = 'application/json', site = 'same-origin') =>
  new Request('http://localhost/api/tasks/complete', {
    method: 'POST',
    headers: { 'content-type': type, 'sec-fetch-site': site },
    body,
  })

describe('the completion API', () => {
  const input = { id: 'bank', revision: 'one' }
  const body = JSON.stringify(input)

  it('forwards one decoded task and the displayed revision', async () => {
    const complete = vi.fn<LatestAgenda['Service']['complete']>(
      () => Effect.void
    )
    const result = await request(Effect.succeed(latest), complete, post(body))
    expect(result.status).toBe(204)
    expect(complete).toHaveBeenCalledExactlyOnceWith(input)
  })

  it.each([
    [new StaleTask(), 409],
    [new UnverifiedOccurrence(), 422],
    [new CompletionApprovalRequired(), 428],
    [new CompletionUnconfirmed({ cause: 'private error' }), 502],
  ] as const)(
    'reports failures without exposing upstream details (%#)',
    async (failure, status) => {
      const result = await request(
        Effect.succeed(latest),
        () => Effect.fail(failure),
        post(body)
      )
      expect(result).toStrictEqual({ status, body: '' })
    }
  )

  it.each([
    [post(body, 'text/plain'), 403],
    [post(body, 'application/json', 'cross-site'), 403],
    [post('{"id":"bank","planTime":123}'), 400],
    [post('{'), 400],
    [post('{"id":12}'), 400],
  ] as const)(
    'rejects invalid requests before writing (%#)',
    async (req, status) => {
      const complete = vi.fn<LatestAgenda['Service']['complete']>(
        () => Effect.void
      )
      const result = await request(Effect.succeed(latest), complete, req)
      expect(result.status).toBe(status)
      expect(complete).not.toHaveBeenCalled()
    }
  )
})
