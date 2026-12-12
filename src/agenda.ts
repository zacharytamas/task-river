import { DateTime, Schema } from 'effect'

import { EventId } from './domain/calendar.ts'
import { ActionId } from './domain/omnifocus.ts'
import { Signal } from './domain/pressure.ts'
import type { ReadPlan } from './read-plan.ts'
import { headline } from './report.ts'

/** A commitment from Fastmail the plan works around. */
export const AgendaEvent = Schema.Struct({
  id: EventId,
  title: Schema.String,
  start: Schema.DateTimeUtc,
  end: Schema.DateTimeUtc,
})
export type AgendaEvent = typeof AgendaEvent.Type

/** Time the plan holds for an action. */
export const AgendaBlock = Schema.Struct({
  id: ActionId,
  title: Schema.String,
  start: Schema.DateTimeUtc,
  end: Schema.DateTimeUtc,
  placement: Schema.Union([
    Schema.Literals(['Active', 'Scheduled', 'Later']),
    // Older saved plans used this name for blocks kept across runs.
    Schema.Literal('Booked').transform('Scheduled'),
  ]),
  estimated: Schema.Boolean,
})
export type AgendaBlock = typeof AgendaBlock.Type

/** What the UI shows: the signal, the week's commitments, and the planned blocks. */
export const Agenda = Schema.Struct({
  now: Schema.DateTimeUtc,
  signal: Signal,
  headline: Schema.String,
  events: Schema.Array(AgendaEvent),
  blocks: Schema.Array(AgendaBlock),
})
export type Agenda = typeof Agenda.Type

const byStart = (a: { start: DateTime.Utc }, b: { start: DateTime.Utc }) =>
  DateTime.toEpochMillis(a.start) - DateTime.toEpochMillis(b.start)

export const agenda = ({
  input,
  events,
  placements,
  pressure,
}: ReadPlan): Agenda => {
  const byId = new Map(input.actions.map((a) => [a.id, a]))
  const title = (id: ActionId) => byId.get(id)?.name ?? id
  const blocks = [...placements].flatMap(([id, p]) =>
    'block' in p
      ? [
          {
            id,
            title: title(id),
            ...p.block,
            placement: p._tag,
            estimated: byId.get(id)?.estimatedMinutes._tag === 'Explicit',
          },
        ]
      : []
  )
  return {
    now: input.now,
    signal: pressure.signal,
    headline: headline(
      {
        actions: input.actions,
        placements,
        pressure,
        defaultMinutes: input.defaultMinutes,
      },
      title
    ),
    events: events
      .map(({ id, title: name, start, end }) => ({
        id,
        title: name,
        start,
        end,
      }))
      .toSorted(byStart),
    blocks: blocks.toSorted(byStart),
  }
}

/** What the page gets: the newest plan, and whether a newer one is coming. */
export const Latest = Schema.Struct({
  agenda: Agenda,
  /** A newer plan is being read; ask again shortly. */
  refreshing: Schema.Boolean,
  /** Why the last read failed, when the plan shown is older than that read. */
  problem: Schema.NullOr(Schema.String),
})
export type Latest = typeof Latest.Type
