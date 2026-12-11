// @effect-diagnostics experimentalApiUsage:off
import type { Html } from 'effect/ui/html'

import type { AgendaBlock } from '#agenda.ts'
import type { ActionId } from '#domain/omnifocus.ts'
import { clockRange } from '#report.ts'
import { TaskMessage } from '#ui/complete-task.ts'

export const TaskItem = (
  h: Html.H<typeof TaskMessage.Type>,
  task: AgendaBlock,
  planTime: number,
  pending: ActionId | null
) =>
  h.li
    .key(`block:${task.id}`)
    .class(task.placement === 'Active' ? 'active' : 'block')
    .children(
      h.time(clockRange(task)),
      h.span(task.title, task.estimated ? null : h.small('no estimate')),
      h.button
        .attr('type', 'button')
        .attr('aria-label', `Complete ${task.title} in OmniFocus`)
        .disabled(pending !== null)
        .on('click', TaskMessage.ClickedComplete({ id: task.id, planTime }))
        .children(pending === task.id ? 'Completing…' : 'Complete')
    )
