import { Schema, SchemaGetter } from 'effect'

import { ActionId, Estimate } from '#domain/task.ts'

const Instant = Schema.OptionFromNullOr(Schema.DateTimeUtcFromString)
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
  tagIds: Schema.optionalKey(Schema.Array(Schema.NonEmptyString)),
  completionToken: Schema.optionalKey(Schema.NullOr(Schema.NonEmptyString)),
  repeat: Schema.optionalKey(
    Schema.NullOr(Schema.Struct({ rule: Schema.String }))
  ),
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
  tags: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        id: Schema.NonEmptyString,
        parentId: Schema.NullOr(Schema.NonEmptyString),
      })
    )
  ),
  omitted: Schema.optionalKey(Schema.Literal(0)),
})
export type Snapshot = typeof Snapshot.Type
