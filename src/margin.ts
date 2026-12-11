import type { Block, Task } from './preview.ts'
import { sync } from './sync.ts'
import type { CalendarEvent } from './sync.ts'
import { instant, nextDay, localZone } from './time.ts'
import type { Interval } from './time.ts'

interface MarginInput {
  now: number
  windows: Interval[]
  tasks: Task[]
  events: Map<string, CalendarEvent>
  s: { tasks: { id: string; name: string; effectiveDueDate: string | null }[] }
  p: ReturnType<typeof sync>
  days: string[]
}
const mins = (t: number) => Math.floor(t + 1e-7)
const gaps = (lo: number, hi: number, intervals: Interval[]) => {
  let x = lo
  const g: number[] = []
  for (const [a, b] of intervals.toSorted((u, v) => u[0] - v[0])) {
    if (a >= hi) {
      break
    }
    if (b <= x) {
      continue
    }
    if (a > x) {
      g.push(a - x)
    }
    x = Math.max(x, b)
  }
  if (hi > x) {
    g.push(hi - x)
  }
  return g
}
export const margin = ({
  now,
  windows,
  tasks,
  events,
  s,
  p,
  days,
}: MarginInput) => {
  const snapshot = { now, windows, tasks, events: [...events.values()] }
  const stress = sync({
    ...snapshot,
    tasks: tasks.map((t) => ({ ...t, minutes: t.minutes ?? 10 })),
  })
  const all = s.tasks.map((t) => ({
    id: t.id,
    title: t.name,
    due: t.effectiveDueDate ? instant(t.effectiveDueDate, localZone) : null,
  }))
  const idx = new Map(tasks.map((t) => [t.id, t]))
  const deadlines = (plan: { blocks: Block[] }, lo: number, hi: number) => {
    const blocks = new Map(plan.blocks.map((b) => [b.id, b]))
    return all
      .filter((t) => {
        const block = blocks.get(t.id)
        return (
          t.due !== null &&
          t.due >= lo &&
          t.due < hi &&
          (!block || block.end > t.due)
        )
      })
      .map((t) => t.title)
  }
  const defaulted = (b: Block) => {
    const task = idx.get(b.id)
    if (!task) {
      throw new Error(`Planned block ${b.id} has no task`)
    }
    return task.minutes === null || task.minutes === undefined
  }
  const stats = days.map((day, i) => {
    const window = windows[i]
    if (!window) {
      throw new Error(`No scheduling window for ${day}`)
    }
    const [start, end] = window
    const lo = Math.max(start, Math.ceil(now))
    const blocks = p.blocks.filter((b) => b.start >= lo && b.start < end)
    const free = gaps(lo, end, [
      ...[...events.values()].map((e): Interval => [e.start, e.end]),
      ...blocks.map((b): Interval => [b.start, b.end]),
    ])
    const cutoff = instant(nextDay(day), localZone)
    const risk = deadlines(p, now, cutoff)
    const stressed = deadlines(stress, now, cutoff)
    const shifted = blocks.filter(
      (b) => !stress.blocks.some((x) => x.id === b.id && x.end <= end)
    )
    return {
      day,
      planned: blocks.length,
      defaulted: blocks.filter(defaulted).length,
      free: mins(free.reduce((a, b) => a + b, 0)),
      largest: mins(Math.max(0, ...free)),
      slip: risk,
      stressMiss: stressed,
      shifted: shifted.length,
    }
  })
  return {
    overdue: all.filter((t) => t.due !== null && t.due < now).length,
    stats,
  }
}
