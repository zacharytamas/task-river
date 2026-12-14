// @effect-diagnostics experimentalApiUsage:off
import {
  mdiCheck,
  mdiDotsHorizontal,
  mdiOpenInNew,
  mdiProgressHelper,
} from '@mdi/js'
import type { Html } from 'effect/ui/html'

import type { AgendaBlock } from '#agenda.ts'
import type { ActionId } from '#domain/task.ts'
import { AppMessage } from '#ui/app-message.ts'
import { AgendaRow } from '#ui/components/agenda-row.ts'
import { Icon } from '#ui/components/icon.ts'

const TaskMenu = (h: Html.H<typeof AppMessage.Type>, task: AgendaBlock) => {
  const link = task.external ?? task.sourceLink
  if (!link) {
    return null
  }
  const id = `task-menu:${encodeURIComponent(task.id)}`
  return [
    h.button
      .class(
        'task-menu-trigger col-start-4 row-start-1 -mr-2 grid min-h-11 w-11 cursor-pointer place-items-center self-stretch rounded-xl text-muted hover:text-task focus-visible:text-task'
      )
      .attr('type', 'button')
      .attr('popovertarget', id)
      .attr('title', 'More actions')
      .attr('aria-label', `More actions for ${task.title}`)
      .children(Icon(h, mdiDotsHorizontal).class('size-5')),
    h.div
      .class('task-menu')
      .attr('id', id)
      .attr('popover', 'auto')
      .children(
        h.a
          .class(
            'flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-medium hover:bg-track focus-visible:bg-track'
          )
          .attr('href', link.href)
          .children(
            Icon(h, mdiOpenInNew).class('size-4 shrink-0 text-muted'),
            `Open in ${link.label}`
          )
      ),
  ]
}

export const TaskItem = (
  h: Html.H<typeof AppMessage.Type>,
  task: AgendaBlock,
  revision: string,
  pending: ActionId | null
) => {
  const row = AgendaRow(h, task).key(`block:${task.id}`)
  const menu = TaskMenu(h, task)
  if (task.external) {
    const { href, label } = task.external
    return row.children(
      h.a
        .class(
          'row-start-1 -ml-2 grid size-11 place-items-center rounded-full text-muted hover:text-task focus-visible:text-task'
        )
        .attr('href', href)
        .attr('title', `Open in ${label}`)
        .attr('aria-label', `Open ${task.title} in ${label}`)
        .children(Icon(h, mdiOpenInNew).class('size-5')),
      menu
    )
  }
  const completing = pending === task.id
  return row.children(
    h.button
      .class(
        'group row-start-1 -ml-2 grid size-11 cursor-pointer place-items-center rounded-full text-muted',
        'enabled:hover:text-task focus-visible:text-task disabled:cursor-wait'
      )
      .attr('type', 'button')
      .attr('title', completing ? 'Completing…' : 'Complete task')
      .attr('aria-label', `Complete ${task.title}`)
      .attr('aria-busy', completing ? 'true' : 'false')
      .disabled(pending !== null)
      .on(
        'click',
        AppMessage.ClickedComplete({
          id: task.id,
          revision: task.completionRevision ?? revision,
        })
      )
      .children(
        completing
          ? Icon(h, mdiProgressHelper).class(
              'size-6 text-task motion-safe:animate-spin'
            )
          : h.span
              .class(
                'grid size-5 place-items-center rounded-full border-2 border-current/80 group-disabled:opacity-40'
              )
              .children(
                Icon(h, mdiCheck).class(
                  'size-4 opacity-0 group-enabled:group-hover:opacity-100 group-focus-visible:opacity-100'
                )
              )
      ),
    menu
  )
}
