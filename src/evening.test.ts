import { describe, expect, it } from 'vitest'

import plan from './preview.ts'
import type { Snapshot, Task } from './preview.ts'

const task: Task = {
  id: 'a',
  title: 'A',
  minutes: 30,
  after: [],
  slots: [
    [1080, 1380],
    [2520, 2820],
  ],
}
const snapshot: Snapshot = {
  now: 720,
  windows: [
    [360, 1380],
    [1800, 2820],
  ],
  busy: [[1080, 1360]],
  tasks: [{ ...task, due: 1370 }],
  owned: [],
  completed: [],
  complete: true,
}

describe(plan, () => {
  it('a full evening slot rolls the task to the next evening and reports the missed deadline', () => {
    const p = plan(snapshot)
    expect(p.blocks[0]?.start).toBe(2520)
    expect(p.late).toStrictEqual(['a'])
  })

  it('daytime remains open to untagged work', () => {
    const open = plan({
      ...snapshot,
      busy: [],
      tasks: [task, { id: 'b', title: 'B', after: [] }],
    })
    expect(open.blocks.map((b) => [b.id, b.start])).toStrictEqual([
      ['b', 720],
      ['a', 1080],
    ])
  })
})
