import { DateTime } from 'effect'

import { Reason } from '#domain/plan.ts'
import type { Placement } from '#domain/plan.ts'
import { SCENARIO_MINUTES } from '#domain/pressure.ts'
import type { Miss, Pressure, WindowPressure } from '#domain/pressure.ts'
import type { Action, ActionId } from '#domain/task.ts'
import type { Interval } from '#domain/time.ts'

export interface ReportInput {
  readonly actions: readonly Action[]
  readonly placements: ReadonlyMap<ActionId, Placement>
  readonly pressure: Pressure
  readonly defaultMinutes: number
}

const local =
  (options: Intl.DateTimeFormatOptions) =>
  (t: DateTime.DateTime): string =>
    DateTime.format(t, {
      locale: 'en-US',
      timeZone: 'America/New_York',
      hourCycle: 'h23',
      ...options,
    })
export const clock = local({ hour: '2-digit', minute: '2-digit' })
const dayClock = local({ weekday: 'short', hour: '2-digit', minute: '2-digit' })
const date = local({ weekday: 'short', month: 'short', day: 'numeric' })
// Noon UTC falls on the same New York calendar day.
export const dateOf = (day: string) =>
  date(DateTime.makeUnsafe(`${day}T12:00:00Z`))
const monthDay = local({ month: 'short', day: 'numeric' })
// Joined by hand: Bun and Node put different words between a date and a time.
const dateClock = (t: DateTime.DateTime) => `${monthDay(t)} ${clock(t)}`
const range = (i: Interval) => `${dayClock(i.start)}–${clock(i.end)}`

const durationWithUnits =
  (hour: string, minute: string) => (minutes: number) => {
    const hours = Math.floor(minutes / 60)
    const rest = minutes % 60
    if (hours === 0) {
      return `${rest}${minute}`
    }
    return rest === 0 ? `${hours}${hour}` : `${hours}${hour} ${rest}${minute}`
  }

const duration = durationWithUnits('h', 'm')
export const agendaDuration = durationWithUnits(' hr', ' min')

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

const windowName = (w: WindowPressure) => `${w.window} on ${dateOf(w.day)}`

export const reasonText = (reason: Reason, title: (id: ActionId) => string) =>
  Reason.match(reason, {
    OnHold: () => 'on hold',
    BlockedUnexplained: () => 'blocked for an unknown reason',
    UnreadableEstimate: () => 'its estimate could not be read',
    Cycle: () => 'its predecessors wait on each other',
    WaitsOn: ({ id }) => `waits on "${title(id)}"`,
    ScheduleConflict: ({ schedules }) =>
      `conflicting schedules: ${schedules.join(' and ')}`,
    NoSlot: ({ schedules }) =>
      schedules.length > 0
        ? `no opening long enough this week for ${schedules.join(' and ')}`
        : 'no opening long enough this week',
  })

const missText = (miss: Miss, title: (id: ActionId) => string) => {
  const due = `due ${dayClock(miss.due)}`
  if (miss._tag === 'Late') {
    return `${due}, planned to finish ${dayClock(miss.finish)}`
  }
  const { placement } = miss
  if (placement._tag === 'Waiting') {
    return `${due}, but deferred until ${date(placement.until)}`
  }
  if (placement._tag === 'Unplaceable') {
    return `${due}, but ${reasonText(placement.reason, title)}`
  }
  return `${due}, with no planned finish`
}

const tightReason = (input: ReportInput, title: (id: ActionId) => string) => {
  const { pressure } = input
  for (const id of pressure.scheduleConflicts) {
    const placement = input.placements.get(id)
    if (
      placement?._tag === 'Unplaceable' &&
      placement.reason._tag === 'ScheduleConflict'
    ) {
      return `"${title(id)}" has ${reasonText(placement.reason, title)}.`
    }
  }
  const window = pressure.windows.find((w) => w.tight && w.blocks > 0)
  if (window) {
    return `${windowName(window)} has ${duration(window.freeMinutes)} free around its work.`
  }
  if (pressure.noSlot.length > 0) {
    return `${plural(pressure.noSlot.length, 'task')} found no opening this week.`
  }
  const [miss] = pressure.scenario.misses
  if (miss) {
    return `If unestimated tasks ran long, "${title(miss.id)}" would miss its deadline.`
  }
  return `If unestimated tasks ran long, ${plural(pressure.scenario.pushedOut.length, 'scheduled task')} would move to another day.`
}

const overdueNote = (pressure: Pressure) =>
  pressure.overdue.length === 0
    ? ''
    : ` ${plural(pressure.overdue.length, 'task')} already overdue.`

const verdict = (input: ReportInput, title: (id: ActionId) => string) => {
  const { pressure } = input
  const [miss] = pressure.misses
  if (miss) {
    const count = plural(pressure.misses.length, 'upcoming deadline')
    return `${count} missed. "${title(miss.id)}": ${missText(miss, title)}.`
  }
  if (pressure.signal === 'TIGHT') {
    return tightReason(input, title)
  }
  const [first] = pressure.windows
  return first
    ? `The work fits. ${windowName(first)} has ${duration(first.freeMinutes)} free, the longest opening ${duration(first.largestMinutes)}.`
    : 'The work fits.'
}

/** The signal and the one-line reason for it. */
export const headline = (
  input: ReportInput,
  title: (id: ActionId) => string
): string =>
  `${input.pressure.signal}: ${verdict(input, title)}${overdueNote(input.pressure)}`

const section = (heading: string, lines: string[]) =>
  lines.length === 0 ? [] : ['', heading, ...lines.map((l) => `  ${l}`)]

const windowLines = (pressure: Pressure) =>
  pressure.windows.map(
    (w) =>
      `${windowName(w)}: ${duration(w.freeMinutes)} free, longest opening ${duration(w.largestMinutes)}, ${plural(w.blocks, 'block')}${w.tight ? ' (tight)' : ''}`
  )

const scenarioLines = (input: ReportInput, title: (id: ActionId) => string) => {
  const { scenario } = input.pressure
  const what = `If unestimated tasks took ${SCENARIO_MINUTES} minutes instead of ${input.defaultMinutes}`
  const effects = [
    ...scenario.misses.map(
      (m) => `"${title(m.id)}" would miss its deadline (${missText(m, title)})`
    ),
    ...scenario.pushedOut.map(
      (id) => `"${title(id)}" would move to another day`
    ),
  ]
  if (effects.length === 0) {
    return [
      `${what}, no additional deadlines would be missed and no tasks would be pushed out.`,
    ]
  }
  return [`${what}:`, ...effects.map((e) => `  ${e}`)]
}

const byStart = (a: { block: Interval }, b: { block: Interval }) =>
  DateTime.toEpochMillis(a.block.start) - DateTime.toEpochMillis(b.block.start)

/** The plan as text for a terminal. */
export const report = (input: ReportInput): string => {
  const names = new Map(input.actions.map((a) => [a.id, a.name]))
  const title = (id: ActionId) => names.get(id) ?? id
  const estimated = new Set(
    input.actions
      .filter((a) => a.estimatedMinutes._tag === 'Explicit')
      .map((a) => a.id)
  )
  const entries = [...input.placements]
  const count = (tag: Placement['_tag']) =>
    entries.filter(([, p]) => p._tag === tag).length
  const active = entries.flatMap(([id, p]) =>
    p._tag === 'Active' ? [{ id, ...p }] : []
  )
  const scheduled = entries
    .flatMap(([id, p]) => (p._tag === 'Scheduled' ? [{ id, ...p }] : []))
    .toSorted(byStart)
  const unplaceable = entries.flatMap(([id, p]) =>
    p._tag === 'Unplaceable' ? [{ id, ...p }] : []
  )

  return [
    headline(input, title),
    'The preview only reads tasks and events.',
    ...section('Windows', windowLines(input.pressure)),
    ...section(
      'Missed deadlines',
      input.pressure.misses.map(
        (m) => `"${title(m.id)}": ${missText(m, title)}`
      )
    ),
    ...section(
      'Already overdue',
      input.pressure.overdue.map(
        (o) =>
          `"${title(o.id)}": was due ${dateClock(o.due)}${'block' in o.placement ? `, scheduled ${range(o.placement.block)}` : ''}`
      )
    ),
    ...section(
      'In progress',
      active.map(
        (p) =>
          `${range(p.block)}  ${title(p.id)}${p.conflicts.length > 0 ? ` (conflicts: ${p.conflicts.join(', ')})` : ''}`
      )
    ),
    ...section(
      'Scheduled today and tomorrow',
      scheduled.map(
        (p) =>
          `${range(p.block)}  ${title(p.id)}${estimated.has(p.id) ? '' : ' (no estimate)'}`
      )
    ),
    ...section(
      'Cannot be placed',
      unplaceable.map((p) => `"${title(p.id)}": ${reasonText(p.reason, title)}`)
    ),
    '',
    `Planned later this week: ${count('Later')}. Waiting until after this week: ${count('Waiting')}.`,
    ...section('Scenario, not a forecast', scenarioLines(input, title)),
  ].join('\n')
}
