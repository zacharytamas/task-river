import { Schema } from 'effect'
import type { DateTime, Option } from 'effect'

export const ActionId = Schema.NonEmptyString.pipe(Schema.brand('ActionId'))
export type ActionId = typeof ActionId.Type

export const Selection = Schema.Struct({
  id: ActionId,
  title: Schema.String,
})

export const SourceLink = Schema.Struct({
  label: Schema.NonEmptyString,
  href: Schema.NonEmptyString,
})
export type SourceLink = typeof SourceLink.Type

export const Proof = Schema.Struct({
  occurrence: Schema.NullOr(Schema.NonEmptyString),
  evidence: Schema.NonEmptyString,
  // The provider checks this exact state inside the write operation.
  conditional: Schema.optionalKey(Schema.Literal(true)),
})
export type Proof = typeof Proof.Type

export type TaskOccurrence = typeof Selection.Type & {
  readonly proof?: Proof
}

/** Missing gets the default duration. Unreadable keeps only that one task off the calendar. */
export const Estimate = Schema.TaggedUnion({
  Explicit: { minutes: Schema.Int },
  Missing: {},
  Unreadable: {},
})
export type Estimate = typeof Estimate.Type

export interface Action {
  readonly id: ActionId
  readonly name: string
  readonly kind: 'action' | 'actionGroup'
  readonly estimatedMinutes: Estimate
  readonly effectiveDeferDate: Option.Option<DateTime.Utc>
  readonly effectiveDueDate: Option.Option<DateTime.Utc>
  readonly predecessorIds: readonly ActionId[]
  readonly hold: 'OnHold' | 'BlockedUnexplained' | null
}

export interface TaskSnapshot {
  readonly actions: readonly Action[]
  readonly evening: ReadonlySet<ActionId>
  readonly proofs: ReadonlyMap<ActionId, Proof>
}
