import plan, { type Snapshot, type Task } from './preview.ts'
import assert from 'node:assert/strict'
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
for (const policy of ['direct', 'chain'] as const) {
  const r = plan({ ...input, policy })
  console.log(
    policy,
    r.blocks.map((b) => `${b.id} ${b.start}..${b.end}`).join(', '),
    'late:',
    r.late,
  )
  assert.deepEqual(r.late, policy === 'chain' ? [] : ['c-submit'])
}
const fallback = plan({
  ...input,
  tasks: [task('unset', { minutes: null }), task('estimated', { minutes: 23 })],
})
assert.deepEqual(Object.fromEntries(fallback.blocks.map((b) => [b.id, b.end - b.start])), {
  unset: 5,
  estimated: 23,
})
console.log('missing estimate = 5; explicit estimate = 23')
const initial = plan(input),
  owned = initial.blocks.map((b) => ({ ...b, eventId: 'cal-' + b.id }))
assert.equal(plan({ ...input, owned }).changes.length, 0)
const next = plan({
  ...input,
  now: 546,
  owned,
  tasks: [...input.tasks, task('new-overdue', { due: 500 })],
})
assert.equal(next.blocks[0]!.start, 540)
assert.equal(next.blocks[1]!.id, 'new-overdue')
assert.equal(next.blocks[1]!.start, 550)
const after = plan({
  ...input,
  now: 580,
  owned,
  tasks: input.tasks.filter((t) => t.id !== 'b-prepare'),
  completed: ['b-prepare'],
})
assert(after.changes.some((c) => c.kind === 'remove' && c.eventId === 'cal-b-prepare'))
assert(after.changes.some((c) => c.kind === 'update' && c.eventId === 'cal-c-submit'))
console.log(
  'rerun no changes; new overdue task bumped pending work; expired submit updated; completed prepare removed',
)
const blocked = plan({
  ...input,
  tasks: [
    task('too-long', { minutes: 1500 }),
    task('future', { defer: 3000 }),
    task('missing', { after: ['absent'] }),
  ],
})
assert.equal(blocked.issues.length, 3)
assert(!blocked.readyToApply)
assert.throws(() => plan({ ...input, complete: false }))
console.log('no slot, unknown predecessor and incomplete reads reported')
