import '#services/schedule-fixture.ts'
import { DateTime, Effect, Layer } from 'effect'
import { describe, expect, it } from 'vitest'

import { id, MONDAY_8AM } from '#domain/fixtures.ts'
import type { Action } from '#domain/task.ts'
import { Executor } from '#services/executor.ts'
import { fakeExecutor, scriptedExecutor } from '#services/fixtures.ts'
import { omniFocus } from '#services/omnifocus.ts'
import type { TagSchedules } from '#services/omnifocus.ts'
import { TaskSource, TaskCompletion } from '#services/tasks.ts'

const task = (name: string) => ({
  id: name,
  name,
  kind: 'action',
  estimatedMinutes: null,
  effectiveDeferDate: null,
  effectiveDueDate: null,
  predecessorIds: [],
  availability: { blocked: false, reasons: [] },
})

const held = (name: string, reason: string) => ({
  ...task(name),
  availability: { blocked: true, reasons: [reason] },
})

const readWith = (result: unknown, schedules?: TagSchedules) =>
  Effect.gen(function* read() {
    const omnifocus = yield* TaskSource
    return yield* omnifocus.read
  }).pipe(
    Effect.provide(omniFocus(fakeExecutor(result), 'local', schedules).reader)
  )

/** A per-tag lookup result that lists every match. */
const ids = (...names: string[]) => ({
  tasks: names.map((name) => ({ id: name })),
  omitted: 0,
})

const assigned = (snapshot: { actions: readonly Action[] }) =>
  snapshot.actions.map((a) => [a.id, a.scheduleIds])

describe('OmniFocus', () => {
  it('reports an Executor outage without exposing transport details', async () => {
    const cause = new Error('private connection details')
    const error = await Effect.runPromise(
      TaskSource.use((source) => source.read).pipe(
        Effect.provide(
          omniFocus(Layer.effect(Executor, Effect.fail(cause))).reader
        ),
        Effect.flip
      )
    )
    expect(error.message).toContain('Could not connect to Executor')
    expect(error.message).not.toContain('private')
    expect(error.cause).toBe(cause)
  })

  it('keeps malformed task data out of the public error message', async () => {
    const error = await Effect.runPromise(
      Effect.flip(
        readWith({
          snapshot: { tasks: [{ ...task('a'), kind: 'private' }] },
          tagged: { fgwMbsDcY56: { tasks: [], omitted: 0 } },
        })
      )
    )
    expect(error.message).toContain('Unexpected Executor result')
    expect(error.message).not.toContain('private')
  })

  it('keeps only tagged matches in the remaining backlog', async () => {
    const backlog = await Effect.runPromise(
      readWith({
        snapshot: { tasks: [task('a'), task('b')] },
        tagged: {
          fgwMbsDcY56: { tasks: [{ id: 'finished' }, { id: 'b' }], omitted: 0 },
        },
      })
    )
    expect(assigned(backlog)).toStrictEqual([
      ['a', []],
      ['b', ['evening']],
    ])
  })

  it('resolves nested mapped tags once and agrees with per-tag lookups', async () => {
    const root = 'fgwMbsDcY56'
    const schedules = {
      [root]: 'evening',
      hyg: 'hygiene',
      am: 'morning',
      pm: 'bedtime',
    }
    const tags = [
      { id: 'deep', parentId: 'child' },
      { id: 'child', parentId: root },
      { id: root, parentId: 'slot' },
      { id: 'sibling', parentId: 'slot' },
      { id: 'slot', parentId: null },
      { id: 'teeth', parentId: 'hyg' },
      { id: 'hyg', parentId: null },
      { id: 'am', parentId: null },
      { id: 'pm', parentId: null },
    ]
    const tasks = [
      { ...task('first'), tagIds: ['deep', root] },
      { ...task('second'), tagIds: ['sibling'] },
      { ...task('third'), tagIds: ['deep'] },
      { ...task('fourth'), tagIds: [root] },
      { ...task('brush'), tagIds: ['teeth', 'am', 'hyg'] },
    ]
    const current = await Effect.runPromise(
      readWith({ snapshot: { tags, tasks } }, schedules)
    )
    const scripts: string[] = []
    const previous = await Effect.runPromise(
      TaskSource.use((source) => source.read).pipe(
        Effect.provide(
          omniFocus(
            scriptedExecutor((script) => {
              scripts.push(script)
              return {
                snapshot: { tasks },
                tagged: {
                  [root]: ids('first', 'third', 'fourth'),
                  hyg: ids('brush'),
                  am: ids('brush'),
                  pm: ids(),
                },
              }
            }),
            'local',
            schedules
          ).reader
        )
      )
    )
    expect(assigned(current)).toStrictEqual([
      ['first', ['evening']],
      ['second', []],
      ['third', ['evening']],
      ['fourth', ['evening']],
      ['brush', ['hygiene', 'morning']],
    ])
    expect(current).toStrictEqual(previous)
    expect(scripts[0]).toContain(JSON.stringify(Object.keys(schedules)))
  })

  it.each([
    [{ tasks: [] }, { fgwMbsDcY56: 'evening', hyg: 'hygiene' }],
    [
      { tasks: [], tags: [{ id: 'fgwMbsDcY56', parentId: null }] },
      { fgwMbsDcY56: 'evening', hyg: 'hygiene' },
    ],
  ])(
    'refuses a read that omits a configured tag (%#)',
    async (snapshot, schedules) => {
      const error = await Effect.runPromise(
        Effect.flip(
          readWith(
            { snapshot, tagged: { fgwMbsDcY56: { tasks: [], omitted: 0 } } },
            schedules
          )
        )
      )
      expect(error._tag).toBe('TaskReadError')
    }
  )

  it('refuses an unknown schedule in the mapping before reading, even when no task uses it', async () => {
    const scripts: string[] = []
    const error = await Effect.runPromise(
      TaskSource.use((source) => source.read).pipe(
        Effect.provide(
          omniFocus(
            scriptedExecutor((script) => {
              scripts.push(script)
              return { snapshot: { tasks: [task('a')], tags: [] } }
            }),
            'local',
            { unused: 'lunch' }
          ).reader
        ),
        Effect.flip
      )
    )
    expect(error._tag).toBe('TaskReadError')
    expect(scripts).toHaveLength(0)
  })

  it('rejects a blank tag ID instead of issuing an unrestricted lookup', async () => {
    const error = await Effect.runPromise(
      Effect.flip(
        readWith(
          { snapshot: { tasks: [] }, tagged: { ' ': ids() } },
          { ' ': 'evening' }
        )
      )
    )
    expect(error.message).toContain('Invalid OmniFocus schedule mapping')
  })

  it('reads with no configured tags and assigns no schedules', async () => {
    const backlog = await Effect.runPromise(
      readWith({ snapshot: { tasks: [task('a')] }, tagged: {} }, {})
    )
    expect(assigned(backlog)).toStrictEqual([['a', []]])
  })

  it.each([
    { tasks: [task('a'), task('a')] },
    { tasks: [], tags: [] },
    {
      tasks: [{ ...task('a'), tagIds: ['missing'] }],
      tags: [{ id: 'fgwMbsDcY56', parentId: null }],
    },
    {
      tasks: [],
      tags: [
        { id: 'fgwMbsDcY56', parentId: null },
        { id: 'fgwMbsDcY56', parentId: null },
      ],
    },
    { tasks: [{ ...task('a'), predecessorIds: ['missing'] }] },
    { tasks: [task('a')], omitted: 1 },
    { tasks: [task('a')], tags: [{ id: 'fgwMbsDcY56', parentId: null }] },
    {
      tasks: [],
      tags: [
        { id: 'fgwMbsDcY56', parentId: 'loop' },
        { id: 'loop', parentId: 'fgwMbsDcY56' },
      ],
    },
    { tasks: [], tags: [{ id: 'fgwMbsDcY56', parentId: 'missing' }] },
  ])('rejects incomplete or ambiguous snapshots (%#)', async (snapshot) => {
    const error = await Effect.runPromise(
      Effect.flip(
        readWith({
          snapshot,
          tagged: { fgwMbsDcY56: { tasks: [], omitted: 0 } },
        })
      )
    )
    expect(error._tag).toBe('TaskReadError')
  })

  it('keeps unexplained blocks and holds separate from known release constraints', async () => {
    const result = await Effect.runPromise(
      readWith({
        snapshot: {
          tasks: [
            held('a', 'onHold'),
            held('b', 'unknown'),
            held('c', 'deferred'),
            held('d', 'predecessor'),
            { ...held('e', 'predecessor'), predecessorIds: ['a'] },
            {
              ...held('f', 'deferred'),
              effectiveDeferDate: '2026-12-15T13:00:00Z',
            },
          ],
        },
        tagged: { fgwMbsDcY56: { tasks: [], omitted: 0 } },
      })
    )
    expect(result.actions.map((t) => t.hold)).toStrictEqual([
      'OnHold',
      'BlockedUnexplained',
      'BlockedUnexplained',
      'BlockedUnexplained',
      null,
      null,
    ])
  })

  it('refuses a tag lookup that left matches out', async () => {
    const error = await Effect.runPromise(
      readWith({
        snapshot: { tasks: [task('a')] },
        tagged: { fgwMbsDcY56: { tasks: [], omitted: 2 } },
      }).pipe(Effect.flip)
    )
    expect(error._tag).toBe('TaskReadError')
  })
})

const block = {
  id: id('bank'),
  proof: { occurrence: null, evidence: 'check-nonrepeat' },
  title: 'Call "the bank"',
  start: MONDAY_8AM,
  end: DateTime.add(MONDAY_8AM, { minutes: 15 }),
  estimated: true,
  placement: 'Scheduled',
  effectiveDeferDate: DateTime.add(MONDAY_8AM, { days: 1 }),
  // A plan saved before the due-date fallback was removed.
  effectiveDueDate: MONDAY_8AM,
} as const

const completeWith = (current: unknown, result: unknown, scripts: string[]) =>
  TaskCompletion.use((writer) => writer.complete(block)).pipe(
    Effect.provide(
      omniFocus(
        scriptedExecutor((script) => {
          scripts.push(script)
          return scripts.length === 1 ? current : result
        })
      ).server
    )
  )

describe('completing in OmniFocus', () => {
  const completed = {
    results: [{ id: 'bank', completed: { id: 'done', status: 'Completed' } }],
  }
  const repeat = { rule: 'FREQ=DAILY' }
  const ordinary = { id: 'bank', repeat: null, deferDate: null, dueDate: null }

  it('omits deferDate so Swiss rejects a task that starts repeating before the write', async () => {
    const scripts: string[] = []
    await Effect.runPromise(completeWith(ordinary, completed, scripts))
    expect(scripts).toHaveLength(2)
    expect(scripts[0]).toContain(JSON.stringify({ text: block.title }))
    expect(scripts[0]).toContain('t.id === "bank"')
    expect(scripts[1]).toBe(
      'return unpack(await tools.swiss.org.swiss.omnifocus_complete_tasks({"tasks":[{"id":"bank"}]}))'
    )
  })

  const date = DateTime.toDateUtc(block.effectiveDeferDate)
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
  const localMinute = local.toISOString().slice(0, 16).replace('T', ' ')

  it('refuses a repeat with a matching due date but no defer date', async () => {
    const scripts: string[] = []
    const error = await Effect.runPromise(
      Effect.flip(
        completeWith(
          { id: 'bank', repeat, dueDate: localMinute, deferDate: null },
          completed,
          scripts
        )
      )
    )
    expect(error._tag).toBe('UnverifiedOccurrence')
    expect(scripts).toHaveLength(1)
  })

  it('refuses a rollover whose own Tuesday defer matches the inherited Tuesday start', async () => {
    const scripts: string[] = []
    const result = await Effect.runPromise(
      Effect.result(
        completeWith(
          { id: 'bank', repeat, deferDate: localMinute },
          completed,
          scripts
        )
      )
    )
    expect(scripts).toHaveLength(1)
    expect(result).toMatchObject({
      _tag: 'Failure',
      failure: { _tag: 'UnverifiedOccurrence' },
    })
  })

  it.each([
    null,
    { id: 'bank' },
    { ...ordinary, id: 'other' },
    { ...ordinary, repeat },
    { ...ordinary, repeat, deferDate: '2026-12-15 08:00' },
  ])(
    'refuses an unverified occurrence before writing (%#)',
    async (current) => {
      const scripts: string[] = []
      const error = await Effect.runPromise(
        Effect.flip(completeWith(current, completed, scripts))
      )
      expect(error._tag).toBe('UnverifiedOccurrence')
      expect(scripts).toHaveLength(1)
    }
  )

  it('never upgrades a planned repeat to an ordinary task after a rule edit', async () => {
    const scripts: string[] = []
    const provider = omniFocus(
      scriptedExecutor((script) => {
        scripts.push(script)
        if (script.includes('schedule_snapshot')) {
          return {
            snapshot: {
              tasks: [
                {
                  ...task('bank'),
                  repeat,
                  effectiveDeferDate: '2026-12-15T13:00:00Z',
                },
              ],
            },
            tagged: { fgwMbsDcY56: { tasks: [], omitted: 0 } },
          }
        }
        return script.includes('find_tasks') ? ordinary : completed
      })
    )
    const failure = await Effect.runPromise(
      Effect.gen(function* changed() {
        const read = yield* TaskSource.use((source) => source.read)
        const proof = read.proofs.get(block.id)
        const target = {
          id: block.id,
          title: block.title,
          ...(proof ? { proof } : {}),
        }
        return yield* Effect.flip(
          TaskCompletion.use((writer) => writer.complete(target))
        )
      }).pipe(Effect.provide(provider.server))
    )
    expect(failure._tag).toBe('UnverifiedOccurrence')
    expect(scripts).toHaveLength(1)
  })

  it('rejects a success for a different task without retrying', async () => {
    const scripts: string[] = []
    const result = {
      results: [{ id: 'other', completed: { status: 'Completed' } }],
    }
    const error = await Effect.runPromise(
      Effect.flip(completeWith(ordinary, result, scripts))
    )
    expect(error._tag).toBe('CompletionUnconfirmed')
    expect(scripts).toHaveLength(2)
  })
})

const guarded = (
  token: string | null,
  result: unknown,
  scripts: string[],
  repeat: unknown
) => {
  const provider = omniFocus(
    scriptedExecutor((script) => {
      scripts.push(script)
      if (script.includes('schedule_snapshot')) {
        return {
          snapshot: {
            tasks: [{ ...task('bank'), repeat, completionToken: token }],
          },
          tagged: { fgwMbsDcY56: { tasks: [], omitted: 0 } },
        }
      }
      return result
    })
  )
  return Effect.gen(function* useGuard() {
    const { source, complete } = yield* TaskCompletion
    const proof = (yield* source.read).proofs.get(block.id)
    return yield* Effect.result(
      complete({
        id: block.id,
        title: block.title,
        ...(proof ? { proof } : {}),
      })
    )
  }).pipe(Effect.provide(provider.server), Effect.runPromise)
}

describe('Swiss conditional completion', () => {
  it('does not fall back to a legacy write for a missing token in a guarded snapshot', async () => {
    const result = await Effect.runPromise(
      readWith({
        snapshot: {
          tasks: [
            { ...task('one'), completionToken: 'guard' },
            { ...task('two'), repeat: null },
          ],
        },
        tagged: { fgwMbsDcY56: { tasks: [], omitted: 0 } },
      })
    )
    expect([...result.proofs.keys()]).toStrictEqual(['one'])
  })

  it.each([null, { rule: 'FREQ=DAILY' }])(
    'uses a single guarded command for a child or direct repeat (%#)',
    async (repeat) => {
      const scripts: string[] = []
      const completionToken = 'opaque "token"'
      const answer = await guarded(
        completionToken,
        { id: 'bank', outcome: 'completed' },
        scripts,
        repeat
      )
      expect(answer._tag).toBe('Success')
      expect(scripts).toHaveLength(2)
      expect(scripts[1]).toBe(
        `return unpack(await tools.swiss.org.swiss.omnifocus_complete_scheduled_task(${JSON.stringify({ id: 'bank', completionToken })}))`
      )
    }
  )

  it.each([
    [{ id: 'bank', outcome: 'changed' }, 'UnverifiedOccurrence'],
    [{ id: 'other', outcome: 'completed' }, 'CompletionUnconfirmed'],
    [null, 'CompletionUnconfirmed'],
  ] as const)(
    'never retries or downgrades after a refusal or a lost result (%#)',
    async (reply, tag) => {
      const scripts: string[] = []
      const answer = await guarded('original', reply, scripts, null)
      expect(answer).toMatchObject({ _tag: 'Failure', failure: { _tag: tag } })
      expect(scripts).toHaveLength(2)
      expect(scripts[1]).toContain('complete_scheduled_task')
    }
  )

  it('refuses a child without a token even when its own rule is null', async () => {
    const scripts: string[] = []
    await expect(guarded(null, null, scripts, null)).resolves.toMatchObject({
      _tag: 'Failure',
      failure: { _tag: 'UnverifiedOccurrence' },
    })
    expect(scripts).toHaveLength(1)
  })
})
