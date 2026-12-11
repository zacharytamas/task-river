import type { Block, Task } from './preview.ts'
import { sync, type CalendarEvent } from './sync.ts'
import { instant, nextDay, localZone, type Interval } from './time.ts'

type MarginInput = {
  now: number
  windows: Interval[]
  tasks: Task[]
  events: Map<string, CalendarEvent>
  s: { tasks: { id: string; name: string; effectiveDueDate: string | null }[] }
  p: ReturnType<typeof sync>
  days: string[]
}
export function margin({ now, windows, tasks, events, s, p, days }: MarginInput) {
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
  const mins = (t: number) => Math.floor(t + 1e-7)
  const idx = new Map(tasks.map((t) => [t.id, t]))
  function gaps(lo: number, hi: number, intervals: Interval[]) {
    let x = lo,
      g: number[] = []
    for (const [a, b] of intervals.sort((u, v) => u[0] - v[0])) {
      if (a >= hi) break
      if (b <= x) continue
      if (a > x) g.push(a - x)
      x = Math.max(x, b)
    }
    if (hi > x) g.push(hi - x)
    return g
  }
  function deadlines(plan: { blocks: Block[] }, lo: number, hi: number) {
    const blocks = new Map(plan.blocks.map((b) => [b.id, b]))
    return all
      .filter(
        (t) =>
          t.due !== null &&
          t.due >= lo &&
          t.due < hi &&
          (!blocks.has(t.id) || blocks.get(t.id)!.end > t.due),
      )
      .map((t) => t.title)
  }
  const stats = days.map((day, i) => {
    const [start, end] = windows[i]!,
      lo = Math.max(start, Math.ceil(now))
    const blocks = p.blocks.filter((b) => b.start >= lo && b.start < end)
    const free = gaps(lo, end, [
      ...[...events.values()].map((e): Interval => [e.start, e.end]),
      ...blocks.map((b): Interval => [b.start, b.end]),
    ])
    const cutoff = instant(nextDay(day), localZone)
    const risk = deadlines(p, now, cutoff)
    const stressed = deadlines(stress, now, cutoff)
    const shifted = blocks.filter((b) => !stress.blocks.some((x) => x.id === b.id && x.end <= end))
    return {
      day,
      planned: blocks.length,
      defaulted: blocks.filter((b) => idx.get(b.id)!.minutes == null).length,
      free: mins(free.reduce((a, b) => a + b, 0)),
      largest: mins(Math.max(0, ...free)),
      slip: risk,
      stressMiss: stressed,
      shifted: shifted.length,
    }
  })
  return { overdue: all.filter((t) => t.due !== null && t.due < now).length, stats }
}
