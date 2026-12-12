import { DateTime, Option, Schema } from 'effect'

import { EventId } from '#domain/calendar.ts'
import { ActionId, TaskOccurrence } from '#domain/omnifocus.ts'
import { Signal } from '#domain/pressure.ts'
import type { ReadPlan } from '#read-plan.ts'
import { headline } from '#report.ts'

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
  ...TaskOccurrence.fields,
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
  signal: Schema.Union([Signal, Schema.Literal('PENDING')]),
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
  const blocks = [...placements].flatMap(([id, p]) => {
    const action = byId.get(id)
    return action && 'block' in p
      ? [
          {
            id,
            title: action.name,
            start: p.block.start,
            end: p.block.end,
            placement: p._tag,
            estimated: action.estimatedMinutes._tag === 'Explicit',
            // An active block belongs to its original occurrence even if the ID now names the next one.
            effectiveDeferDate:
              p._tag === 'Active'
                ? (input.savedBlocks.get(id)?.effectiveDeferDate ?? null)
                : Option.getOrNull(action.effectiveDeferDate),
          },
        ]
      : []
  })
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

export const CompleteTaskRequest = Schema.Struct({
  id: ActionId,
  planTime: Schema.Int,
})
export type CompleteTaskRequest = typeof CompleteTaskRequest.Type
