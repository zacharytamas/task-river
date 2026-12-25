/** Plans the same awkward weeks with the working tree and an older commit, and shows the smallest week that differs. */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { DateTime, Option } from 'effect'

import { action, at, id, MONDAY_8AM, planInput } from '#domain/fixtures.ts'
import type { PlanInput } from '#domain/plan.ts'
import type { Action, ActionId } from '#domain/task.ts'
import type { Interval } from '#domain/time.ts'

const WEEKS = 8000
const STATES = [
  'missing',
  'unreadable',
  'group',
  'hold',
  'cycle',
  'prerequisites',
  'saved',
  'defer',
  'events',
  'schedule',
  'full evening',
  'close deadlines',
] as const
type State = (typeof STATES)[number]
const PRESSURE = new Set<State>(['full evening', 'close deadlines'])
interface Week {
  readonly states: readonly State[]
  readonly input: PlanInput
}

const generate = (seed: number): Week => {
  // Spread the seeds out, or neighbouring weeks start with the same draws.
  let state = ((seed + 1) * 69_621_919) % 2_147_483_647
  const pick = (limit: number) => {
    state = (state * 48_271) % 2_147_483_647
    return Math.floor((state / 2_147_483_647) * limit)
  }
  // Order matters most when time is short and deadlines are close, so most weeks have both.
  // The other states hide each other's effects, so a week uses about a third of them.
  const states = STATES.filter((name) =>
    PRESSURE.has(name) ? pick(4) > 0 : pick(3) === 0
  )
  const has = (name: State) => states.includes(name) && pick(3) === 0
  const now = states.includes('full evening')
    ? at('2026-12-14T21:30')
    : MONDAY_8AM
  const after = (minutes: number) => DateTime.add(now, { minutes })
  const size = 4 + pick(20)
  // Two tasks swap places only when their deadlines are a few minutes apart.
  const dueSteps = states.includes('close deadlines') ? 12 : 600
  const savedBlocks = new Map<ActionId, Interval>()
  const actions = Array.from({ length: size }, (_, index): Action => {
    const name = `task-${index}`
    const minutes = 5 * (1 + pick(12))
    if (has('saved')) {
      const start = 5 * (pick(120) - 6)
      savedBlocks.set(id(name), {
        start: after(start),
        end: after(start + minutes),
      })
    }
    const earlier = Array.from(
      { length: has('prerequisites') ? 1 + pick(3) : pick(2) },
      () => pick(has('cycle') ? size : index)
    )
    const task = action(name, {
      ...(has('missing') ? {} : { minutes }),
      ...(has('unreadable')
        ? { estimatedMinutes: { _tag: 'Unreadable' } }
        : {}),
      kind: has('group') ? 'actionGroup' : 'action',
      hold: has('hold') ? 'OnHold' : null,
      scheduleIds: has('schedule') ? ['evening'] : [],
      predecessorIds:
        index === 0 ? [] : [...new Set(earlier)].map((n) => id(`task-${n}`)),
      effectiveDeferDate: has('defer')
        ? Option.some(after(5 * pick(400)))
        : Option.none(),
      effectiveDueDate:
        pick(2) === 0
          ? Option.some(after(5 * (pick(dueSteps) - 6)))
          : Option.none(),
    })
    return task
  })
  const busy = Array.from({ length: states.includes('events') ? 6 : 0 }, () => {
    const start = pick(900)
    return { start: after(start), end: after(start + 7 + pick(180)) }
  })
  return { states, input: planInput({ now, actions, savedBlocks, busy }) }
}

const load = async (root: string) => {
  const { plan } = await import(path.join(root, 'src/domain/plan.ts'))
  const { assess } = await import(path.join(root, 'src/domain/pressure.ts'))
  return (input: PlanInput): Record<string, unknown> => ({
    ...Object.fromEntries(plan(input)),
    ...assess(input),
  })
}

const main = async (ref: string) => {
  const root = path.resolve(import.meta.dirname, '../../..')
  const before = mkdtempSync(path.join(tmpdir(), 'planner-'))
  try {
    const archive = execFileSync('git', ['archive', ref], {
      cwd: root,
      maxBuffer: 1e9,
    })
    execFileSync('tar', ['-x', '-C', before], { input: archive })
    symlinkSync(
      path.join(root, 'node_modules'),
      path.join(before, 'node_modules')
    )
    const [run, runBefore] = await Promise.all([load(root), load(before)])
    const changes = (input: PlanInput) => {
      const [now, then] = [run(input), runBefore(input)]
      return Object.keys({ ...then, ...now }).flatMap((key) => {
        const [a, b] = [then[key], now[key]].map((x) => JSON.stringify(x))
        return a === b ? [] : [`${key}\n    before ${a}\n    now    ${b}`]
      })
    }
    const shrink = (input: PlanInput): PlanInput => {
      const smaller = input.actions
        .map((dropped) => ({
          ...input,
          actions: input.actions
            .filter((a) => a !== dropped)
            .map((a) => ({
              ...a,
              predecessorIds: a.predecessorIds.filter((n) => n !== dropped.id),
            })),
        }))
        .find((candidate) => changes(candidate).length > 0)
      return smaller ? shrink(smaller) : input
    }
    const changed = Array.from({ length: WEEKS }, (_, seed) =>
      generate(seed)
    ).filter(({ input }) => changes(input).length > 0)
    console.log(`${changed.length} of ${WEEKS} weeks changed since ${ref}`)
    const [first] = changed.toSorted(
      (a, b) => a.input.actions.length - b.input.actions.length
    )
    if (!first) {
      return
    }
    const shared = STATES.map((name) => ({
      name,
      share: changed.filter(({ states }) => states.includes(name)).length,
    })).toSorted((a, b) => b.share - a.share)
    // A state in far more of these than usual points at the cause.
    console.log(
      `Changed weeks by state: ${shared.map(({ name, share }) => `${name} ${Math.round((100 * share) / changed.length)}%`).join(', ')}`
    )
    const input = shrink(first.input)
    const names = new Set(input.actions.map((a) => a.id))
    console.log(`\nSmallest changed week, now ${JSON.stringify(input.now)}:`)
    for (const { name: _name, ...task } of input.actions) {
      console.log(`  ${JSON.stringify(task)}`)
    }
    console.log(`  events ${JSON.stringify(input.busy)}`)
    const saved = [...input.savedBlocks].filter(([key]) => names.has(key))
    console.log(`  saved ${JSON.stringify(saved)}`)
    console.log(`\nDifferences:\n  ${changes(input).join('\n  ')}`)
    process.exitCode = 1
  } finally {
    rmSync(before, { recursive: true, force: true })
  }
}

await main(process.argv[2] ?? 'origin/main')
