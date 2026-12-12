// @effect-diagnostics experimentalApiUsage:off
import type { Html } from 'effect/ui/html'

import type { AgendaBlock } from '#agenda.ts'
import type { ActionId } from '#domain/omnifocus.ts'
import { TaskMessage } from '#ui/complete-task.ts'
import { AgendaRow } from '#ui/components/agenda-row.ts'

export const TaskItem = (
  h: Html.H<typeof TaskMessage.Type>,
  task: AgendaBlock,
  planTime: number,
  pending: ActionId | null
) =>
  AgendaRow(h, task)
    .key(`block:${task.id}`)
    .class('border-task', task.placement === 'Active' && 'font-semibold')
    .children(
      h.button
        .class(
          'cursor-pointer rounded-md border px-[9px] py-[5px] text-sm/[1.4] text-task',
          'enabled:hover:bg-task/10 disabled:cursor-wait disabled:text-muted'
        )
        .attr('type', 'button')
        .attr('aria-label', `Complete ${task.title} in OmniFocus`)
        .disabled(pending !== null)
        .on('click', TaskMessage.ClickedComplete({ id: task.id, planTime }))
        .children(pending === task.id ? 'Completing…' : 'Complete')
    )
