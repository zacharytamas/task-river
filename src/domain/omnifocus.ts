import { Schema, SchemaGetter } from 'effect'

export const ActionId = Schema.String.pipe(Schema.brand('ActionId'))
export type ActionId = typeof ActionId.Type

// Older saved plans lack the defer date used to check repeating occurrences.
export const TaskOccurrence = Schema.Struct({
  id: ActionId,
  title: Schema.String,
  effectiveDeferDate: Schema.optionalKey(Schema.NullOr(Schema.DateTimeUtc)),
})
export type TaskOccurrence = typeof TaskOccurrence.Type

const Instant = Schema.OptionFromNullOr(Schema.DateTimeUtcFromString)

/** Missing gets the default duration. Unreadable keeps only that one task off the calendar. */
export const Estimate = Schema.TaggedUnion({
  Explicit: { minutes: Schema.Int },
  Missing: {},
  Unreadable: {},
})
export type Estimate = typeof Estimate.Type

const isMinutes = Schema.is(Schema.Int.check(Schema.isGreaterThan(0)))

const EstimateFromMinutes = Schema.Unknown.pipe(
  Schema.decodeTo(Estimate, {
    decode: SchemaGetter.transform((u): Estimate => {
      // A zero-minute block can't go on a calendar, so 0 gets the default like a missing estimate.
      if (u === null || u === 0) {
        return { _tag: 'Missing' }
      }
      if (isMinutes(u)) {
        return { _tag: 'Explicit', minutes: u }
      }
      return { _tag: 'Unreadable' }
    }),
    encode: SchemaGetter.forbiddenEncoding,
  })
)

/** One remaining action or action group, as `omnifocus_schedule_snapshot` reports it. */
export const Action = Schema.Struct({
  id: ActionId,
  name: Schema.String,
  kind: Schema.Literals(['action', 'actionGroup']),
  estimatedMinutes: EstimateFromMinutes,
  effectiveDeferDate: Instant,
  effectiveDueDate: Instant,
  predecessorIds: Schema.Array(ActionId),
  availability: Schema.Struct({
    blocked: Schema.Boolean,
    reasons: Schema.Array(
      Schema.Literals(['deferred', 'predecessor', 'onHold', 'unknown'])
    ),
  }),
})
export type Action = typeof Action.Type

export const Snapshot = Schema.Struct({
  tasks: Schema.Array(Action),
})
export type Snapshot = typeof Snapshot.Type
