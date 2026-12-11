import plan, { type Snapshot, type Task } from './preview.ts'
import assert from 'node:assert/strict'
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
const p = plan(snapshot)
assert.equal(p.blocks[0]!.start, 2520)
assert.deepEqual(p.late, ['a'])
const open = plan({ ...snapshot, busy: [], tasks: [task, { id: 'b', title: 'B', after: [] }] })
assert.deepEqual(
  open.blocks.map((b) => [b.id, b.start]),
  [
    ['b', 720],
    ['a', 1080],
  ],
)
console.log(
  'Full task rolls to next evening and reports missed deadline; daytime remains open to untagged work.',
)
