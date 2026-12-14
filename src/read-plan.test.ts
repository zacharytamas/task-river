// Effect's KeyValueStore is still marked unstable.
// @effect-diagnostics unstableApiUsage:off
import '#services/schedule-fixture.ts'
import { DateTime, Effect, Layer, Option, Schema } from 'effect'
import { KeyValueStore } from 'effect/persistence'
import { TestClock } from 'effect/testing'
import { describe, expect, it } from 'vitest'

import { Agenda, AgendaBlock, agenda } from '#agenda.ts'
import { EventId } from '#domain/calendar.ts'
import { action, at, id as actionId, MONDAY_8AM } from '#domain/fixtures.ts'
import { previewReport } from '#preview-report.ts'
import { readPlan } from '#read-plan.ts'
import { replan, replanFrom } from '#replan.ts'
import { makeLatest } from '#server/latest.ts'
import { Calendar } from '#services/calendar.ts'
import { fakeExecutor } from '#services/fixtures.ts'
import { memoryTasks } from '#services/memory.ts'
import { omniFocus } from '#services/omnifocus.ts'
import { PlanStore } from '#services/plan-store.ts'
import type { TaskSource } from '#services/tasks.ts'

const task = (id: string, name: string, estimatedMinutes: number | null) => ({
  id,
  name,
  kind: 'action',
  estimatedMinutes,
  effectiveDeferDate: null,
  effectiveDueDate: null,
  predecessorIds: [],
  availability: { blocked: false, reasons: [] },
})

const omnifocus = {
  snapshot: {
    tasks: [task('a', 'Call the bank', 15), task('b', 'Read chapter', null)],
  },
  tagged: { fgwMbsDcY56: { tasks: [{ id: 'b' }], omitted: 0 } },
}

const calendar = {
  items: [
    {
      id: 'standup',
      title: 'Standup',
      calendarIds: { work: true },
      isAllDay: false,
      start: '2026-12-14T08:00:00',
      duration: 'PT30M',
      timeZone: 'America/New_York',
    },
    {
      id: 'call',
      title: 'Team call',
      calendarIds: { home: true },
      isAllDay: false,
      start: '2026-12-14T08:30:00',
      duration: 'PT15M',
      timeZone: 'America/New_York',
    },
    {
      id: 'holiday',
      title: 'Holiday',
      isAllDay: true,
      start: '2026-12-14T00:00:00',
      duration: 'P1D',
      timeZone: null,
    },
  ],
}

const services = Layer.mergeAll(
  Calendar.layer.pipe(Layer.provide(fakeExecutor(calendar))),
  PlanStore.layer.pipe(Layer.provide(KeyValueStore.layerMemory))
).pipe(Layer.provideMerge(omniFocus(fakeExecutor(omnifocus)).reader))

const atMonday8am = <A, E>(
  effect: Effect.Effect<A, E, TaskSource | Calendar | PlanStore>
) =>
  Effect.runPromise(
    Effect.gen(function* withFixedClock() {
      yield* TestClock.setTime(DateTime.toEpochMillis(MONDAY_8AM))
      return yield* effect
    }).pipe(Effect.provide(Layer.merge(services, TestClock.layer())))
  )

const time = (t: DateTime.Utc) => DateTime.formatIso(t)

describe('reading the plan', () => {
  it('plans around timed events on every calendar and ignores all-day events', async () => {
    const text = await atMonday8am(previewReport)
    const lines = text.split('\n')
    const start = lines.indexOf('Scheduled today and tomorrow')
    expect(lines[0]?.startsWith('ROOM: ')).toBeTruthy()
    expect(lines.slice(start + 1, start + 3)).toStrictEqual([
      '  Mon 08:45–09:00  Call the bank',
      '  Mon 17:00–17:05  Read chapter (no estimate)',
    ])
  })

  it('gives the UI the same blocks and events, and survives JSON', async () => {
    const view = await atMonday8am(readPlan(new Map()).pipe(Effect.map(agenda)))
    const codec = Schema.toCodecJson(Agenda)
    const wire = JSON.stringify(Schema.encodeSync(codec)(view))
    const back = Schema.decodeUnknownSync(codec)(JSON.parse(wire))
    expect(back.headline.startsWith('ROOM: ')).toBeTruthy()
    expect(back.events.map((e) => [e.title, time(e.start)])).toStrictEqual([
      ['Standup', '2026-12-14T13:00:00.000Z'],
      ['Team call', '2026-12-14T13:30:00.000Z'],
    ])
    expect(
      back.blocks.map((b) => [b.title, time(b.start), b.placement, b.estimated])
    ).toStrictEqual([
      ['Call the bank', '2026-12-14T13:45:00.000Z', 'Scheduled', true],
      ['Read chapter', '2026-12-14T22:00:00.000Z', 'Scheduled', false],
    ])
  })

  it('reads a legacy block and saves it as scheduled', () => {
    const block = {
      id: 'a',
      title: 'Call the bank',
      start: '2026-12-14T15:00:00.000Z',
      end: '2026-12-14T15:15:00.000Z',
      placement: 'Booked',
      estimated: true,
    }
    const codec = Schema.toCodecJson(AgendaBlock)
    const restored = Schema.decodeSync(codec)(block)
    expect(restored.placement).toBe('Scheduled')
    expect(Schema.encodeSync(codec)(restored)).toStrictEqual({
      ...block,
      placement: 'Scheduled',
    })
  })

  it('keeps the blocks the saved plan committed to, then saves the new plan', async () => {
    const { saved, blocks } = await atMonday8am(
      Effect.gen(function* holdSavedBlocks() {
        const store = yield* PlanStore
        const first = (yield* replan).view
        // Pretend the last plan put the bank call at 10:00.
        yield* store.save({
          ...first,
          blocks: first.blocks.map((b) =>
            b.title === 'Call the bank'
              ? {
                  ...b,
                  start: at('2026-12-14T10:00'),
                  end: at('2026-12-14T10:15'),
                }
              : b
          ),
        })
        const { view } = yield* replan
        return { saved: yield* store.load, blocks: view.blocks }
      })
    )
    const bank = blocks.find((b) => b.title === 'Call the bank')
    expect(bank && time(bank.start)).toBe('2026-12-14T15:00:00.000Z')
    expect(saved.pipe(Option.map((a) => a.blocks))).toStrictEqual(
      Option.some(blocks)
    )
  })
})

describe('when OmniFocus reuses an active task ID for tomorrow', () => {
  const tomorrow = at('2026-12-15T08:00')
  const block: AgendaBlock = {
    id: actionId('a'),
    title: 'Call the bank',
    start: MONDAY_8AM,
    end: at('2026-12-14T08:15'),
    placement: 'Active',
    estimated: true,
  }
  const saved: Agenda = {
    now: MONDAY_8AM,
    signal: 'ROOM',
    headline: 'Saved',
    events: [],
    blocks: [block],
  }
  const next = {
    snapshot: {
      tasks: [
        { ...task('a', block.title, 15), effectiveDeferDate: time(tomorrow) },
      ],
    },
    tagged: { fgwMbsDcY56: { tasks: [], omitted: 0 } },
  }
  const refresh = (current: Option.Option<Agenda>) =>
    replanFrom(current).pipe(
      Effect.map(({ view }) => view),
      Effect.provide(
        Layer.fresh(
          Layer.merge(
            omniFocus(fakeExecutor(next)).reader,
            Calendar.layer.pipe(Layer.provide(fakeExecutor({ items: [] })))
          )
        )
      ),
      Effect.orDie
    )

  it('keeps the original occurrence on the active row after an external completion', async () => {
    const view = await atMonday8am(refresh(Option.some(saved)))
    expect(view.blocks).toStrictEqual([block])
  })

  it('keeps the active time but withdraws completion when an ordinary task starts repeating', async () => {
    const ordinary = {
      ...block,
      proof: { occurrence: null, evidence: 'check-nonrepeat' },
    }
    const repeat = {
      snapshot: {
        tasks: [
          { ...task('a', block.title, 15), repeat: { rule: 'FREQ=DAILY' } },
        ],
      },
      tagged: { fgwMbsDcY56: { tasks: [], omitted: 0 } },
    }
    const { view } = await atMonday8am(
      replanFrom(Option.some({ ...saved, blocks: [ordinary] })).pipe(
        Effect.provide([
          omniFocus(fakeExecutor(repeat)).reader,
          Calendar.layer.pipe(Layer.provide(fakeExecutor({ items: [] }))),
        ]),
        Effect.orDie
      )
    )
    expect(view.blocks).toStrictEqual([block])
  })

  it.each(['same', 'advanced', null])(
    'keeps the active time without adopting another guarded occurrence (%s)',
    async (completionToken) => {
      const proof = {
        conditional: true as const,
        occurrence: null,
        evidence: 'same',
      }
      const result = {
        snapshot: {
          tasks: [
            {
              ...task('a', block.title, 15),
              repeat: { rule: 'FREQ=DAILY' },
              completionToken,
            },
          ],
        },
        tagged: { fgwMbsDcY56: { tasks: [], omitted: 0 } },
      }
      const { view } = await atMonday8am(
        replanFrom(
          Option.some({ ...saved, blocks: [{ ...block, proof }] })
        ).pipe(
          Effect.provide([
            omniFocus(fakeExecutor(result)).reader,
            Calendar.layer.pipe(Layer.provide(fakeExecutor({ items: [] }))),
          ]),
          Effect.orDie
        )
      )
      expect(view.blocks).toStrictEqual([
        completionToken === 'same' ? { ...block, proof } : block,
      ])
    }
  )

  it('releases the active row after confirmed completion even if the file stays unchanged', async () => {
    const latest = await atMonday8am(
      Effect.gen(function* releaseBlock() {
        const store = {
          scope: 'test',
          load: Effect.succeedSome(saved),
          save: () => Effect.void,
        }
        const server = yield* makeLatest(refresh, store, () => Effect.void)
        yield* server.complete({
          id: block.id,
          revision: (yield* server.get).revision,
        })
        yield* TestClock.adjust(0)
        return yield* server.get
      }).pipe(Effect.scoped)
    )
    expect(latest.agenda.blocks[0]?.start).toStrictEqual(tomorrow)
  })
})

describe('planning clock', () => {
  const tasks = memoryTasks('clock', [
    { action: action('next', { minutes: 5 }), occurrence: 'next' },
  ])
  const delayedRead = (from: string, to: string, ranges: string[]) =>
    Effect.runPromise(
      Effect.gen(function* delay() {
        yield* TestClock.setTime(DateTime.toEpochMillis(at(from)))
        return yield* readPlan(new Map(), at('2026-12-14T08:30'))
      }).pipe(
        Effect.provide([
          tasks,
          TestClock.layer(),
          Layer.succeed(Calendar)({
            read: (range) =>
              Effect.gen(function* events() {
                ranges.push(time(range.end))
                yield* TestClock.setTime(DateTime.toEpochMillis(at(to)))
                return [
                  {
                    id: EventId.make('meeting'),
                    title: 'Meeting',
                    isAllDay: false as const,
                    start: at('2026-12-14T08:07:30'),
                    end: at('2026-12-14T09:00'),
                  },
                ]
              }),
          }),
        ])
      )
    )

  it.each([
    ['08:02:29', '08:02:29'],
    ['08:02:30', '08:02:30'],
    ['08:02:31', '09:00:00'],
    ['08:02:40', '09:00:00'],
  ])('uses the time after providers return at %s', async (end, expected) => {
    const read = await delayedRead(
      '2026-12-14T08:02:20',
      `2026-12-14T${end}`,
      []
    )
    expect(agenda(read).blocks[0]?.start).toStrictEqual(
      at(`2026-12-14T${expected}`)
    )
    expect(read.input.now).toStrictEqual(at(`2026-12-14T${end}`))
  })

  it('refreshes the calendar horizon across local midnight', async () => {
    const ranges: string[] = []
    const read = await delayedRead(
      '2026-12-14T23:59:59',
      '2026-12-15T00:00:01',
      ranges
    )
    expect(ranges).toStrictEqual([
      '2026-12-21T05:00:00.000Z',
      '2026-12-22T05:00:00.000Z',
    ])
    expect(read.input.now).toStrictEqual(at('2026-12-15T00:00:01'))
  })
})
