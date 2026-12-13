// @effect-diagnostics experimentalApiUsage:off
import type { View } from 'effect/ui'
import type { Html } from 'effect/ui/html'
import { makeTabs } from 'effect/ui/kit'

import { AgendaTab, AppMessage } from '#ui/app-message.ts'

export const AgendaTabsKit = makeTabs({ value: AgendaTab })
const tabs = AgendaTab.literals.map((value) => ({ value }))

const focusRing =
  'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-task'

export const AgendaTabs = (
  h: Html.H<typeof AppMessage.Type>,
  selected: AgendaTab,
  panel: View.Children<typeof AppMessage.Type, never>
) =>
  AgendaTabsKit(h, {
    props: { value: selected, tabs, activateOnFocus: true },
    onEmit: {
      Selected: ({ value }) => AppMessage.SelectedAgendaTab({ tab: value }),
    },
    view: (parts) =>
      parts.root(h.div.class('mt-4')).children(
        parts
          .list(
            h.div
              .class('grid grid-cols-3 border-b border-muted/25')
              .attr('aria-label', 'Agenda days')
          )
          .children(
            tabs.map(({ value }) =>
              parts
                .tab({
                  element: h.button.class(
                    'min-h-11 cursor-pointer border-b-2 border-transparent text-muted',
                    'hover:text-foreground data-active:border-task data-active:font-bold data-active:text-foreground',
                    focusRing
                  ),
                  value,
                })
                .children(value)
            )
          ),
        parts
          .panel({ element: h.div.class(focusRing), value: selected })
          ?.children(panel)
      ),
  })
