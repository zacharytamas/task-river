import { Schema } from 'effect'

import { EventId } from '#domain/calendar.ts'
import { Signal } from '#domain/pressure.ts'
import { ActionId, Selection, Proof, SourceLink } from '#domain/task.ts'
import { byStart } from '#domain/time.ts'
import type { ReadPlan } from '#read-plan.ts'
import { headline, reasonText } from '#report.ts'

/** A commitment from Fastmail the plan works around. */
export const AgendaEvent = Schema.Struct({
  id: EventId,
  title: Schema.String,
  start: Schema.DateTimeUtc,
  end: Schema.DateTimeUtc,
})
export type AgendaEvent = typeof AgendaEvent.Type

/** Time the plan holds for an action. */
const Block = Schema.Struct({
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

export const AgendaBlock = Schema.Struct({
  ...Block.fields,
  completionRevision: Schema.optionalKey(Schema.NonEmptyString),
  /** Set when only the source app can complete the task. */
  external: Schema.optionalKey(SourceLink),
  /** Where a task this app can complete lives in its source app. */
  sourceLink: Schema.optionalKey(SourceLink),
})
export type AgendaBlock = typeof AgendaBlock.Type

/** A task whose schedules leave it no time, or no longer allow the block in progress. */
export const SchedulingProblem = Schema.Struct({
  id: ActionId,
  title: Schema.String,
  reason: Schema.Literals(['ScheduleConflict', 'NoSlot', 'OutsideWindow']),
  schedules: Schema.Array(Schema.String),
})
export type SchedulingProblem = typeof SchedulingProblem.Type

export const problemText = ({ reason, schedules }: SchedulingProblem) =>
  reason === 'OutsideWindow'
    ? `in progress outside ${schedules.join(' and ') || 'planning hours'}`
    : reasonText({ _tag: reason, schedules }, (id) => id)

/** What the UI shows: the signal, the week's commitments, and the planned blocks. */
export const Agenda = Schema.Struct({
  now: Schema.DateTimeUtc,
  signal: Schema.Union([Signal, Schema.Literal('PENDING')]),
  headline: Schema.String,
  // Plans saved before schedules were configurable have none.
  problems: Schema.optionalKey(Schema.Array(SchedulingProblem)),
  events: Schema.Array(AgendaEvent),
  blocks: Schema.Array(AgendaBlock),
})
export type Agenda = typeof Agenda.Type

const SavedBlock = Schema.Struct({
  ...Block.fields,
  proof: Schema.optionalKey(Proof),
})
export const SavedPlan = Schema.Struct({
  ...Agenda.fields,
  blocks: Schema.Array(SavedBlock),
  /** The end of a completed block, until the next successful refresh. */
  releasedUntil: Schema.optionalKey(Schema.DateTimeUtc),
})
export type SavedPlan = typeof SavedPlan.Type

// An active reservation must never pick up a successor's completion token. If
// its conditional write would already fail, show the source link until it ends.
const activeProof = (saved: Proof | undefined, current: Proof | undefined) => {
  if (!current || !saved) {
    return
  }
  if (
    (current.conditional || saved.conditional) &&
    (current.conditional !== saved.conditional ||
      current.evidence !== saved.evidence)
  ) {
    return
  }
  return saved
}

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
    const current = proofs.get(id)
    const proof =
      p._tag === 'Active' && !p.startedNow
        ? activeProof(input.savedBlocks.get(id)?.proof, current)
        : current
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
  const problems = [...placements].flatMap(([id, p]): SchedulingProblem[] => {
    if (p._tag === 'Active' && p.conflicts.includes('outsideWindow')) {
      const schedules = p.scheduleNames ?? []
      return [{ id, title: title(id), reason: 'OutsideWindow', schedules }]
    }
    if (
      p._tag === 'Unplaceable' &&
      (p.reason._tag === 'ScheduleConflict' || p.reason._tag === 'NoSlot')
    ) {
      const { _tag: reason, schedules } = p.reason
      return [{ id, title: title(id), reason, schedules }]
    }
    return []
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
    problems,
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
