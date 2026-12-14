// @effect-diagnostics unstableApiUsage:off
import '#services/schedule-fixture.ts'
import { DateTime, Effect, Layer, Option, Schema } from 'effect'
import { HttpRouter } from 'effect/http'
import { KeyValueStore } from 'effect/persistence'
import { TestClock } from 'effect/testing'
import { describe, expect, it, vi } from 'vitest'

import { Latest } from '#agenda.ts'
import { action, id, MONDAY_8AM, at } from '#domain/fixtures.ts'
import { scheduleCatalog } from '#domain/schedule.ts'
import { readPlan } from '#read-plan.ts'
import { replanFrom } from '#replan.ts'
import { Schedules } from '#schedule-config.ts'
import { Api } from '#server/api.ts'
import { LatestAgenda } from '#server/latest.ts'
import { Calendar } from '#services/calendar.ts'
import { scriptedExecutor } from '#services/fixtures.ts'
import { memoryTasks } from '#services/memory.ts'
import { omniFocus } from '#services/omnifocus.ts'
import { PlanStore } from '#services/plan-store.ts'
import { TaskSource, TaskCompletion } from '#services/tasks.ts'

const calendar = Layer.succeed(Calendar)({ read: () => Effect.succeed([]) })
const monday = TestClock.setTime(DateTime.toEpochMillis(MONDAY_8AM))
const server = LatestAgenda.layer.pipe(
  Layer.provide(PlanStore.layer),
  Layer.provide(calendar)
)
const memory = (scope: string) =>
  memoryTasks(scope, [
    { action: action('a'), occurrence: 'first' },
    {
      action: action('b', { scheduleIds: ['evening'] }),
      occurrence: 'second',
    },
  ])
const evening = 'fgwMbsDcY56'
const row = (name: string) => ({
  id: name,
  name,
  kind: 'action',
  estimatedMinutes: null,
  effectiveDeferDate: null,
  effectiveDueDate: null,
  predecessorIds: [],
  availability: { blocked: false, reasons: [] },
})
const swiss = (enriched: boolean) => {
  let open = true
  return omniFocus(
    scriptedExecutor((script) => {
      if (script.includes('schedule_snapshot')) {
        const tasks = open ? [row('a'), row('b')] : [row('b')]
        if (!enriched) {
          return {
            snapshot: { tasks },
            tagged: { fgwMbsDcY56: { tasks: [{ id: 'b' }], omitted: 0 } },
          }
        }
        return {
          snapshot: {
            tracked: [],
            tags: [
              { id: evening, parentId: null },
              { id: 'child', parentId: evening },
            ],
            tasks: tasks.map((t) => ({
              ...t,
              repeat: null,
              tagIds: t.id === 'b' ? ['child'] : [],
              projectId: null,
              flagged: false,
              effectiveFlagged: false,
              plannedDate: null,
            })),
          },
        }
      }
      if (script.includes('find_tasks')) {
        return { id: 'a', repeat: null, deferDate: null }
      }
      if (!open || !script.includes('complete_tasks({"tasks":[{"id":"a"}]})')) {
        throw new Error('Unexpected write')
      }
      open = false
      return {
        results: [{ id: 'a', completed: { id: 'copy', status: 'Completed' } }],
      }
    })
  ).server
}
const environments = [
  ['memory', () => memory('test')],
  ['Swiss with tag ancestry', () => swiss(true)],
  ['Swiss without snapshot repeat metadata', () => swiss(false)],
] as const
describe.each(environments)('%s', (_, provider) => {
  it('plans in order, completes once and refreshes against the same source', async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* exercise() {
        yield* monday
        const latest = yield* LatestAgenda
        const first = yield* latest.get
        const request = { id: id('a'), revision: first.revision }
        yield* latest.complete(request)
        yield* TestClock.adjust(0)
        return {
          first,
          next: yield* latest.get,
          replay: yield* Effect.flip(latest.complete(request)),
        }
      }).pipe(
        Effect.provide(server),
        Effect.provide([
          provider(),
          KeyValueStore.layerMemory,
          TestClock.layer(),
        ])
      )
    )
    expect(result.first.agenda.signal).toBe('ROOM')
    expect(
      result.first.agenda.blocks.map((b) => [b.id, b.start])
    ).toStrictEqual([
      ['a', MONDAY_8AM],
      ['b', at('2026-12-14T17:00')],
    ])
    expect(result.next.agenda.blocks.map((b) => [b.id, b.start])).toStrictEqual(
      [['b', at('2026-12-14T17:00')]]
    )
    expect(result.next.revision).not.toBe(result.first.revision)
    expect(result.replay._tag).toBe('StaleTask')
  })
})

const ids = (...names: string[]) => ({
  tasks: names.map((name) => ({ id: name })),
  omitted: 0,
})
const planAt655 = (source: Layer.Layer<TaskSource>) =>
  Effect.runPromise(
    Effect.gen(function* brushing() {
      yield* TestClock.setTime(DateTime.toEpochMillis(at('2026-12-14T06:55')))
      const { placements, pressure } = yield* readPlan(new Map())
      return { placements, pressure }
    }).pipe(Effect.provide([source, calendar, TestClock.layer()]))
  )
describe('schedule parity', () => {
  // The acceptance brushing case, plus a task whose schedules never overlap.
  const assignments = [
    ['trim-nails', ['hygiene'], ['hyg']],
    ['brush-am', ['morning', 'hygiene'], ['teeth', 'am']],
    ['read', ['morning', 'bedtime'], ['am', 'pm']],
  ] as const
  const tagSchedules = { hyg: 'hygiene', am: 'morning', pm: 'bedtime' }
  const rows = assignments.map(([name, , tagIds]) => ({
    ...row(name),
    estimatedMinutes: 5,
    repeat: null,
    tagIds,
  }))
  const sources = {
    memory: memoryTasks(
      'brushing',
      assignments.map(([name, scheduleIds]) => ({
        action: action(name, { minutes: 5, scheduleIds }),
        occurrence: name,
      }))
    ),
    'Swiss with tag ancestry': omniFocus(
      scriptedExecutor(() => ({
        snapshot: {
          tags: [
            { id: 'hyg', parentId: null },
            { id: 'teeth', parentId: 'hyg' },
            { id: 'am', parentId: null },
            { id: 'pm', parentId: null },
          ],
          tasks: rows,
        },
      })),
      'local',
      tagSchedules
    ).reader,
    'Swiss tag lookups': omniFocus(
      scriptedExecutor(() => ({
        snapshot: { tasks: rows.map(({ tagIds: _tags, ...r }) => r) },
        // A lookup by `hyg` includes tasks tagged with its child `teeth`.
        tagged: {
          hyg: ids('trim-nails', 'brush-am'),
          am: ids('brush-am', 'read'),
          pm: ids('read'),
        },
      })),
      'local',
      tagSchedules
    ).reader,
  }

  it('places and explains equivalent assignments the same way in every provider', async () => {
    const [inMemory, ...others] = await Promise.all(
      Object.values(sources).map(planAt655)
    )
    expect(inMemory?.placements.get(id('brush-am'))).toMatchObject({
      block: { start: at('2026-12-14T06:55') },
    })
    expect(inMemory?.placements.get(id('trim-nails'))).toMatchObject({
      block: { start: at('2026-12-14T21:00') },
    })
    expect(inMemory?.placements.get(id('read'))).toMatchObject({
      _tag: 'Unplaceable',
      reason: { _tag: 'ScheduleConflict' },
    })
    expect(others).toStrictEqual([inMemory, inMemory])
  })

  it('lets persistence return a schedule reference before planning validates it', async () => {
    const source = memoryTasks('custom', [
      { action: action('a', { scheduleIds: ['study'] }), occurrence: 'a' },
    ])
    const data = await Effect.runPromise(
      TaskSource.use((s) => s.read).pipe(Effect.provide(source))
    )
    expect(data.actions[0]?.scheduleIds).toStrictEqual(['study'])
  })

  it('uses the same custom catalog for tag mappings, memory assignments and planning', async () => {
    const catalog = scheduleCatalog({
      study: { name: 'Study', ranges: [['13:00', '14:00']] },
    })
    const customSources = [
      memoryTasks('custom', [
        {
          action: action('study', { scheduleIds: ['study'] }),
          occurrence: 'a',
        },
      ]),
      omniFocus(
        scriptedExecutor(() => ({
          snapshot: {
            tags: [{ id: 'tag', parentId: null }],
            tasks: [{ ...row('study'), tagIds: ['tag'] }],
          },
        })),
        'local',
        { tag: 'study' }
      ).reader,
    ]
    const results = await Promise.all(
      customSources.map((source) =>
        Effect.runPromise(
          Effect.gen(function* customCatalog() {
            yield* monday
            return yield* readPlan(new Map())
          }).pipe(
            Effect.provide([source, calendar, TestClock.layer()]),
            Effect.provideService(Schedules, catalog)
          )
        )
      )
    )
    for (const result of results) {
      expect(result.placements.get(id('study'))).toMatchObject({
        block: { start: at('2026-12-14T13:00') },
      })
    }
  })

  it('rejects an unknown schedule at the planning boundary', async () => {
    const error = await Effect.runPromise(
      readPlan(new Map()).pipe(
        Effect.provide([
          calendar,
          memoryTasks('unknown', [
            {
              action: action('a', { scheduleIds: ['lunch'] }),
              occurrence: 'a',
            },
          ]),
        ]),
        Effect.flip
      )
    )
    expect(error._tag).toBe('TaskReadError')
  })
})

describe('finishing early', () => {
  it('starts the next task on each completion and keeps it active across refreshes', async () => {
    const provider = memoryTasks('early', [
      {
        action: action('clean', { minutes: 30 }),
        occurrence: 'first',
        next: { action: action('clean'), occurrence: 'second' },
      },
      { action: action('dishes', { minutes: 10 }), occurrence: 'dishes' },
      { action: action('vacuum'), occurrence: 'vacuum' },
    ])
    const result = await Effect.runPromise(
      Effect.gen(function* finishEarly() {
        yield* monday
        const latest = yield* LatestAgenda
        const before = yield* latest.get
        yield* TestClock.adjust({ minutes: 11, seconds: 20 })
        yield* latest.complete({ id: id('clean'), revision: before.revision })
        yield* TestClock.adjust(0)
        const after = yield* latest.get
        yield* TestClock.adjust('1 minute')
        yield* latest.get
        yield* TestClock.adjust(0)
        const again = yield* latest.get
        yield* latest.complete({ id: id('dishes'), revision: again.revision })
        yield* TestClock.adjust(0)
        return { before, after, again, second: yield* latest.get }
      }).pipe(
        Effect.provide(server),
        Effect.provide([provider, KeyValueStore.layerMemory, TestClock.layer()])
      )
    )
    expect(result.before.agenda.blocks[1]?.start).toStrictEqual(
      at('2026-12-14T08:30')
    )
    expect(result.after.agenda.blocks[0]).toMatchObject({
      id: 'dishes',
      placement: 'Active',
      start: at('2026-12-14T08:11:20'),
      end: at('2026-12-14T08:21:20'),
    })
    expect(result.after.agenda.blocks[1]).toMatchObject({
      id: 'vacuum',
      start: at('2026-12-14T08:25'),
    })
    expect(result.second.agenda.blocks[0]).toMatchObject({
      id: 'vacuum',
      placement: 'Active',
      start: at('2026-12-14T08:12:20'),
    })
    expect(result.again.agenda.blocks[0]).toMatchObject({
      id: 'dishes',
      placement: 'Active',
      start: at('2026-12-14T08:11:20'),
    })
  })
})

const omniFocusLink = (encodedId: string) => ({
  label: 'OmniFocus',
  href: `omnifocus:///task/${encodedId}`,
})

describe('provider identity', () => {
  it('opens a repeat in the source app without exposing proof or attempting a write', async () => {
    const scripts: string[] = []
    const provider = omniFocus(
      scriptedExecutor((script) => {
        scripts.push(script)
        return {
          snapshot: {
            tasks: [
              { ...row('repeat'), repeat: { rule: 'FREQ=DAILY' } },
              { ...row('ordinary'), repeat: null },
            ],
          },
          tagged: { fgwMbsDcY56: { tasks: [], omitted: 0 } },
        }
      })
    )
    const { blocks, error } = await Effect.runPromise(
      Effect.gen(function* checkRepeat() {
        yield* monday
        const latest = yield* LatestAgenda
        const { agenda, revision } = yield* latest.get
        const failure = yield* Effect.flip(
          latest.complete({ id: id('repeat'), revision })
        )
        return { blocks: agenda.blocks, error: failure }
      }).pipe(
        Effect.provide(server),
        Effect.provide([
          provider.server,
          KeyValueStore.layerMemory,
          TestClock.layer(),
        ])
      )
    )
    expect(
      blocks.map(({ external, sourceLink }) => ({ external, sourceLink }))
    ).toStrictEqual([
      { external: omniFocusLink('repeat'), sourceLink: undefined },
      { external: undefined, sourceLink: omniFocusLink('ordinary') },
    ])
    expect(JSON.stringify(blocks)).not.toContain('proof')
    expect(error._tag).toBe('UnverifiedOccurrence')
    expect(scripts).toHaveLength(1)
  })

  it('links a guarded task to its source while keeping its row revision', async () => {
    const provider = omniFocus(
      scriptedExecutor(() => ({
        snapshot: {
          tasks: [
            { ...row('guarded/1'), completionToken: 'token' },
            { ...row('unguarded'), completionToken: null },
          ],
        },
        tagged: { fgwMbsDcY56: { tasks: [], omitted: 0 } },
      }))
    )
    const blocks = await Effect.runPromise(
      Effect.gen(function* readLinks() {
        yield* monday
        const latest = yield* LatestAgenda
        return (yield* latest.get).agenda.blocks
      }).pipe(
        Effect.provide(server),
        Effect.provide([
          provider.server,
          KeyValueStore.layerMemory,
          TestClock.layer(),
        ])
      )
    )
    expect(blocks[0]).toMatchObject({
      sourceLink: omniFocusLink('guarded%2F1'),
      completionRevision: expect.any(String),
    })
    expect(blocks[0]).not.toHaveProperty('external')
    expect(blocks[1]).toMatchObject({ external: omniFocusLink('unguarded') })
    expect(blocks[1]).not.toHaveProperty('sourceLink')
    expect(blocks[1]).not.toHaveProperty('completionRevision')
  })

  it('offers no source link for a provider without one', async () => {
    const blocks = await Effect.runPromise(
      Effect.gen(function* readMemory() {
        yield* monday
        return (yield* (yield* LatestAgenda).get).agenda.blocks
      }).pipe(
        Effect.provide(server),
        Effect.provide([
          memory('no-links'),
          KeyValueStore.layerMemory,
          TestClock.layer(),
        ])
      )
    )
    expect(blocks.length).toBeGreaterThan(0)
    for (const block of blocks) {
      expect(block).not.toHaveProperty('external')
      expect(block).not.toHaveProperty('sourceLink')
    }
  })

  it.each([
    { nextId: 'a', expected: ['a', 'b'] },
    { nextId: 'new', expected: ['b'] },
  ])(
    'keeps only live dependencies when a rolls over to $nextId',
    async ({ nextId, expected }) => {
      const provider = memoryTasks('dependencies', [
        {
          action: action('a'),
          occurrence: 'first',
          next: { action: action(nextId), occurrence: 'second' },
        },
        { action: action('b'), occurrence: 'other' },
        {
          action: action('dependent', { predecessorIds: [id('a'), id('b')] }),
          occurrence: 'dependent',
        },
      ])
      const remaining = await Effect.runPromise(
        Effect.gen(function* rollover() {
          const { source, complete } = yield* TaskCompletion
          const proof = (yield* source.read).proofs.get(id('a'))
          if (!proof) {
            return yield* Effect.die('Missing proof')
          }
          yield* complete({ id: id('a'), title: 'a', proof })
          return yield* source.read
        }).pipe(Effect.provide(provider))
      )
      expect(remaining.proofs.get(id(nextId))?.occurrence).toBe('second')
      expect(
        remaining.actions.find((a) => a.id === 'dependent')?.predecessorIds
      ).toStrictEqual(expected)
    }
  )

  it('returns 409 for a replay after rollover without exposing evidence or completing twice', async () => {
    const provider = memoryTasks('http', [
      {
        action: action('a'),
        occurrence: 'private-first',
        next: { action: action('a'), occurrence: 'private-second' },
      },
    ])
    const { handler, dispose } = HttpRouter.toWebHandler(
      Api.pipe(
        Layer.provide(server),
        Layer.provide([provider, KeyValueStore.layerMemory])
      ),
      { disableLogger: true }
    )
    const get = async () => {
      const response = await handler(new Request('http://localhost/api/agenda'))
      return await response.text()
    }
    const decode = Schema.decodeSync(
      Schema.fromJsonString(Schema.toCodecJson(Latest))
    )
    const clock = vi
      .spyOn(Date, 'now')
      .mockReturnValue(DateTime.toEpochMillis(MONDAY_8AM))
    try {
      const body = await get()
      expect(body).not.toMatch(/private-first|proof/u)
      const first = decode(body)
      const post = (revision: string) =>
        handler(
          new Request('http://localhost/api/tasks/complete', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ revision, id: 'a' }),
          })
        )
      const confirmed = await post(first.revision)
      const second = await vi.waitUntil(async () => {
        const current = decode(await get())
        return current.revision === first.revision ? undefined : current
      })
      expect(second.agenda.now).toStrictEqual(first.agenda.now)
      expect(second.agenda.blocks.map((b) => b.id)).toStrictEqual(['a'])
      const replay = await post(first.revision)
      const next = await post(second.revision)
      expect([confirmed.status, replay.status, next.status]).toStrictEqual([
        204, 409, 204,
      ])
    } finally {
      clock.mockRestore()
      await dispose()
    }
  })

  it('isolates disk plans across stores, rejects old tabs and rotates revisions on restart', async () => {
    const get = LatestAgenda.use((s) => s.get).pipe(Effect.provide(server))
    const result = await Effect.runPromise(
      Effect.gen(function* switching() {
        yield* monday
        const first = yield* get.pipe(Effect.provide(memory('one')))
        const second = yield* LatestAgenda.use((s) =>
          Effect.gen(function* other() {
            const current = yield* s.get
            const stale = yield* Effect.flip(
              s.complete({ id: id('a'), revision: first.revision })
            )
            return { current, stale }
          })
        ).pipe(
          Effect.provide(
            server.pipe(
              Layer.provide(
                memoryTasks('two', [
                  {
                    action: { ...action('a'), name: 'other' },
                    occurrence: 'first',
                  },
                ])
              )
            )
          )
        )
        const restarted = yield* get.pipe(
          Effect.provide(memoryTasks('one', []))
        )
        return { first, second, restarted }
      }).pipe(Effect.provide([TestClock.layer(), KeyValueStore.layerMemory]))
    )
    expect(
      result.second.current.agenda.blocks.map((b) => b.title)
    ).toStrictEqual(['other'])
    expect(result.second.stale._tag).toBe('StaleTask')
    expect(result.restarted.agenda).toStrictEqual(result.first.agenda)
    expect(result.restarted.revision).not.toBe(result.first.revision)
  })

  it.each(['Booked', 'Scheduled'])(
    'keeps legacy %s reservations without granting write access',
    async (placement) => {
      const provider = swiss(true)
      const result = await Effect.runPromise(
        Effect.gen(function* legacy() {
          yield* monday
          const kv = yield* KeyValueStore.KeyValueStore
          const raw = {
            now: DateTime.formatIso(MONDAY_8AM),
            signal: 'ROOM',
            headline: 'old',
            events: [],
            blocks: [
              {
                id: 'a',
                title: 'a',
                placement,
                estimated: false,
                start: '2026-12-14T15:00:00.000Z',
                end: '2026-12-14T15:05:00.000Z',
                proof: { occurrence: null, evidence: 'check-nonrepeat' },
              },
            ],
          }
          yield* kv.set('plan', JSON.stringify(raw))
          const other = yield* PlanStore.use((s) => s.load).pipe(
            Effect.provide(PlanStore.layer.pipe(Layer.provide(memory('other'))))
          )
          return yield* LatestAgenda.use((latest) =>
            Effect.gen(function* verify() {
              const current = yield* latest.get
              const rejected = yield* Effect.flip(
                latest.complete({ id: id('a'), revision: current.revision })
              )
              const fresh = yield* replanFrom(Option.some(current.agenda))
              return { other, rejected, fresh }
            })
          ).pipe(Effect.provide(server))
        }).pipe(
          Effect.provide([
            provider,
            calendar,
            TestClock.layer(),
            KeyValueStore.layerMemory,
          ])
        )
      )
      expect(result.other._tag).toBe('None')
      expect(result.rejected._tag).toBe('UnverifiedOccurrence')
      expect(result.fresh.view.blocks[0]?.start).toStrictEqual(
        at('2026-12-14T10:00')
      )
    }
  )

  it('keeps the active proof on an edit even when the provider issues new evidence', async () => {
    const provider = memoryTasks('edit', [
      {
        action: action('a', {
          effectiveDeferDate: Option.some(at('2026-12-15T08:00')),
        }),
        occurrence: 'same',
      },
    ])
    const proof = { occurrence: 'same', evidence: 'old' }
    const saved = {
      now: MONDAY_8AM,
      signal: 'ROOM',
      headline: 'saved',
      events: [],
      blocks: [
        {
          id: id('a'),
          title: 'a',
          start: MONDAY_8AM,
          end: at('2026-12-14T08:05'),
          estimated: false,
          placement: 'Scheduled',
          proof,
        },
      ],
    } as const
    const result = await Effect.runPromise(
      Effect.gen(function* edit() {
        yield* monday
        const { view } = yield* replanFrom(Option.some(saved))
        const [block] = view.blocks
        if (!block) {
          return yield* Effect.die('Missing active block')
        }
        const error = yield* Effect.flip(
          TaskCompletion.use((writer) => writer.complete(block))
        )
        return { block, error }
      }).pipe(Effect.provide([provider, calendar, TestClock.layer()]))
    )
    expect(result.block).toMatchObject({
      placement: 'Active',
      proof,
      start: MONDAY_8AM,
    })
    expect(result.error._tag).toBe('UnverifiedOccurrence')
  })

  it('rejects a writer from a different instance even with the same scope', async () => {
    const writer = TaskCompletion.use((w) => Effect.succeed(w)).pipe(
      Effect.provide(memory('one'))
    )
    const failure = await Effect.runPromise(
      Effect.gen(function* mismatch() {
        const other = yield* writer
        return yield* LatestAgenda.use((s) => s.get).pipe(
          Effect.provide(server),
          Effect.provideService(TaskCompletion, other),
          Effect.flip
        )
      }).pipe(Effect.provide([memory('one'), KeyValueStore.layerMemory]))
    )
    expect(failure._tag).toBe('RefreshFailed')
  })

  it('advances the next row on a proven external rollover and refuses the old evidence', async () => {
    const provider = memoryTasks('repeat', [
      {
        action: action('a'),
        occurrence: 'first',
        next: {
          action: action('a', {
            effectiveDeferDate: Option.some(at('2026-12-15T08:00')),
          }),
          occurrence: 'second',
        },
      },
      { action: action('next'), occurrence: 'next' },
    ])
    const result = await Effect.runPromise(
      Effect.gen(function* rollover() {
        yield* monday
        const writer = yield* TaskCompletion
        const first = (yield* replanFrom(Option.none())).view
        const [target] = first.blocks
        if (!target) {
          return yield* Effect.die('Missing block')
        }
        yield* writer.complete(target)
        yield* TestClock.adjust('2 minutes')
        const second = (yield* replanFrom(Option.some(first))).view
        const replay = yield* Effect.flip(writer.complete(target))
        const remaining = yield* TaskSource.use((s) => s.read)
        return { second, replay, remaining }
      }).pipe(Effect.provide([calendar, provider, TestClock.layer()]))
    )
    expect(result.second.blocks.map((b) => [b.id, b.start])).toStrictEqual([
      ['next', at('2026-12-14T08:02')],
      ['a', at('2026-12-15T08:00')],
    ])
    expect(result.replay._tag).toBe('UnverifiedOccurrence')
    expect(result.remaining.proofs.get(id('a'))?.occurrence).toBe('second')
  })
})
