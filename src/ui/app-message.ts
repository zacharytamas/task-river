// @effect-diagnostics experimentalApiUsage:off
import { Schema } from 'effect'
import { UiSchema } from 'effect/ui'

import { CompleteTaskRequest } from '#agenda.ts'

export const AgendaTab = Schema.Literals(['Today', 'Tomorrow', 'Later'])
export type AgendaTab = typeof AgendaTab.Type

export const AppMessage = UiSchema.TaggedEnum({
  ClickedComplete: CompleteTaskRequest.fields,
  FinishedCompletion: { problem: Schema.NullOr(Schema.String) },
  SelectedAgendaTab: { tab: AgendaTab },
})
