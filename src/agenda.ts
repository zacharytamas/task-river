import { Schema } from 'effect'

import { EventId } from '#domain/calendar.ts'
import { Signal } from '#domain/pressure.ts'
import { ActionId, Selection, Proof } from '#domain/task.ts'
import { byStart } from '#domain/time.ts'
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
  ...Selection.fields,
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

const SavedBlock = Schema.Struct({
  ...AgendaBlock.fields,
  proof: Schema.optionalKey(Proof),
})
export const SavedPlan = Schema.Struct({
  ...Agenda.fields,
  blocks: Schema.Array(SavedBlock),
})
export type SavedPlan = typeof SavedPlan.Type

export const agenda = ({
  proofs,
  input,
  events,
  placements,
  pressure,
}: ReadPlan): SavedPlan => {
  const byId = new Map(input.actions.map((a) => [a.id, a]))
  const title = (id: ActionId) => byId.get(id)?.name ?? id
  const blocks = [...placements].flatMap(([id, p]) => {
    const action = byId.get(id)
    const proof =
      p._tag === 'Active' ? input.savedBlocks.get(id)?.proof : proofs.get(id)
    return action && 'block' in p
      ? [
          {
            id,
            title: action.name,
            start: p.block.start,
            end: p.block.end,
            placement: p._tag,
            estimated: action.estimatedMinutes._tag === 'Explicit',
            ...(proof ? { proof } : {}),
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
  scope: Schema.NonEmptyString,
  revision: Schema.NonEmptyString,
  /** A newer plan is being read; ask again shortly. */
  refreshing: Schema.Boolean,
  /** Why the last read failed, when the plan shown is older than that read. */
  problem: Schema.NullOr(Schema.String),
})
export type Latest = typeof Latest.Type

export const CompleteTaskRequest = Schema.Struct({
  id: ActionId,
  revision: Schema.NonEmptyString,
})
export type CompleteTaskRequest = typeof CompleteTaskRequest.Type
