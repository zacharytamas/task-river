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
      'border-b border-muted/25',
      task.placement === 'Active' && 'font-semibold'
    )
    .children(
      h.button
        .class(
          'group -my-1 -mr-2 grid size-11 shrink-0 cursor-pointer place-items-center rounded-full text-muted',
          'enabled:hover:text-task focus-visible:text-task disabled:cursor-wait'
        )
        .attr('type', 'button')
        .attr('title', completing ? 'Completing…' : 'Complete in OmniFocus')
        .attr('aria-label', `Complete ${task.title} in OmniFocus`)
        .attr('aria-busy', completing ? 'true' : 'false')
        .disabled(pending !== null)
        .on('click', TaskMessage.ClickedComplete({ id: task.id, planTime }))
        .children(
          completing
            ? Icon(h, mdiProgressHelper).class(
                'size-6 text-task motion-safe:animate-spin'
              )
            : h.span
                .class(
                  'grid size-5 place-items-center rounded-full border-[1.5px] group-disabled:opacity-40'
                )
                .children(
                  Icon(h, mdiCheck).class(
                    'size-4 opacity-0 group-enabled:group-hover:opacity-100 group-focus-visible:opacity-100'
                  )
                )
        )
    )
}
