// @effect-diagnostics experimentalApiUsage:off
import { mdiCheck, mdiProgressHelper } from '@mdi/js'
import type { Html } from 'effect/ui/html'

import type { AgendaBlock } from '#agenda.ts'
import type { ActionId } from '#domain/omnifocus.ts'
import { TaskMessage } from '#ui/complete-task.ts'
import { AgendaRow } from '#ui/components/agenda-row.ts'
import { Icon } from '#ui/components/icon.ts'

export const TaskItem = (
  h: Html.H<typeof TaskMessage.Type>,
  task: AgendaBlock,
  planTime: number,
  pending: ActionId | null
) => {
  const completing = pending === task.id
  return AgendaRow(h, task)
    .key(`block:${task.id}`)
    .class(
      'items-center border-task',
      task.placement === 'Active' && 'font-semibold'
    )
    .children(
      h.button
        .class(
          '-my-1 grid size-11 shrink-0 cursor-pointer place-items-center rounded-lg bg-task/10 text-task',
          'enabled:hover:bg-task/20 disabled:cursor-wait disabled:bg-muted/10 disabled:text-muted'
        )
        .attr('type', 'button')
        .attr('title', completing ? 'Completing…' : 'Complete in OmniFocus')
        .attr('aria-label', `Complete ${task.title} in OmniFocus`)
        .attr('aria-busy', completing ? 'true' : 'false')
        .disabled(pending !== null)
        .on('click', TaskMessage.ClickedComplete({ id: task.id, planTime }))
        .children(
          Icon(h, completing ? mdiProgressHelper : mdiCheck).class(
            'size-6',
            completing && 'motion-safe:animate-spin'
          )
        )
    )
}
