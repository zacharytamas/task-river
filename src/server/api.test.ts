// Effect's HTTP modules are still marked unstable.
// @effect-diagnostics unstableApiUsage:off
import { Effect, Layer, Schema } from 'effect'
import { HttpRouter } from 'effect/http'
import { describe, expect, it } from 'vitest'

import { Latest } from '#agenda.ts'
import { MONDAY_8AM } from '#domain/fixtures.ts'
import { Api } from '#server/api.ts'
import { LatestAgenda, RefreshFailed } from '#server/latest.ts'

const latest: Latest = {
  agenda: {
    now: MONDAY_8AM,
    signal: 'ROOM',
    headline: 'ROOM: saved',
    events: [],
    blocks: [],
  },
  refreshing: true,
  problem: null,
}

const request = async (get: LatestAgenda['Service']['get']) => {
  const { handler, dispose } = HttpRouter.toWebHandler(
    Api.pipe(Layer.provide(Layer.succeed(LatestAgenda, { get }))),
    { disableLogger: true }
  )
  const response = await handler(new Request('http://localhost/api/agenda'))
  const body = await response.text()
  await dispose()
  return { status: response.status, body }
}

describe('the agenda API', () => {
  it('answers with the latest plan as JSON', async () => {
    const { status, body } = await request(Effect.succeed(latest))
    expect(status).toBe(200)
    expect(
      Schema.decodeUnknownSync(
        Schema.fromJsonString(Schema.toCodecJson(Latest))
      )(body)
    ).toStrictEqual(latest)
  })

  it('says why when there is no plan to show', async () => {
    const { status, body } = await request(
      Effect.fail(new RefreshFailed({ message: 'Set EXECUTOR_TOKEN' }))
    )
    expect([status, body]).toStrictEqual([502, 'Set EXECUTOR_TOKEN'])
  })
})
