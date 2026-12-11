import { describe, expect, it } from 'vitest'

import plan from './preview.ts'
import type { Snapshot, Task } from './preview.ts'

// Offsets here are minutes past midnight on one example day.
const task = (id: string, props: Partial<Task> = {}): Task => ({
  id,
  title: id,
  after: [],
  minutes: 10,
  ...props,
})
const input: Snapshot = {
  now: 540,
  windows: [
    [360, 1380],
    [1800, 2820],
  ],
  busy: [[560, 575]],
  tasks: [
    task('a-file'),
    task('b-prepare'),
    task('c-submit', { after: ['b-prepare'], due: 560 }),
    task('d-call', { defer: 600 }),
  ],
  owned: [],
  completed: [],
  complete: true,
}
const owned = plan(input).blocks.map((b) => ({ ...b, eventId: `cal-${b.id}` }))

describe(plan, () => {
  it.each([
    ['direct', ['c-submit']],
    ['chain', []],
  ] as const)('the %s policy reports late tasks %j', (policy, late) => {
    expect(plan({ ...input, policy }).late).toStrictEqual(late)
  })

  it('a missing estimate defaults to 5 minutes and an explicit one is kept', () => {
    const fallback = plan({
      ...input,
      tasks: [
        task('unset', { minutes: null }),
        task('estimated', { minutes: 23 }),
      ],
    })
    expect(
      Object.fromEntries(fallback.blocks.map((b) => [b.id, b.end - b.start]))
    ).toStrictEqual({ unset: 5, estimated: 23 })
  })

  it('a rerun over its own owned events makes no changes', () => {
    expect(plan({ ...input, owned }).changes).toHaveLength(0)
  })

  it('a new overdue task bumps pending work', () => {
    const next = plan({
      ...input,
      now: 546,
      owned,
      tasks: [...input.tasks, task('new-overdue', { due: 500 })],
    })
    expect(next.blocks.slice(0, 2)).toMatchObject([
      { start: 540 },
      { id: 'new-overdue', start: 550 },
    ])
  })

  it('completion removes the owned event and the expired submit is updated', () => {
    const after = plan({
      ...input,
      now: 580,
      owned,
      tasks: input.tasks.filter((t) => t.id !== 'b-prepare'),
      completed: ['b-prepare'],
    })
    expect(after.changes).toContainEqual(
      expect.objectContaining({ kind: 'remove', eventId: 'cal-b-prepare' })
    )
    expect(after.changes).toContainEqual(
      expect.objectContaining({ kind: 'update', eventId: 'cal-c-submit' })
    )
  })

  it('no slot, an unknown predecessor and incomplete reads are reported', () => {
    const blocked = plan({
      ...input,
      tasks: [
        task('too-long', { minutes: 1500 }),
        task('future', { defer: 3000 }),
        task('missing', { after: ['absent'] }),
      ],
    })
    expect(blocked.issues).toHaveLength(3)
    expect(blocked.readyToApply).toBeFalsy()
    expect(() => plan({ ...input, complete: false })).toThrow(
      'Partial snapshot'
    )
  })
})
