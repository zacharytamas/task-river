// @effect-diagnostics experimentalApiUsage:off
import type { View } from 'effect/ui'
import type { Html } from 'effect/ui/html'
import { makeTabs } from 'effect/ui/kit'

import { AgendaTab, AppMessage } from '#ui/app-message.ts'

export const AgendaTabsKit = makeTabs({ value: AgendaTab })
const tabs = AgendaTab.literals.map((value) => ({ value }))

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
              .class(
                'grid grid-cols-3 rounded-full border border-line bg-track p-0.5'
              )
              .attr('aria-label', 'Agenda days')
          )
          .children(
            tabs.map(({ value }) =>
              parts
                .tab({
                  element: h.button.class(
                    'min-h-11 cursor-pointer rounded-full font-medium text-muted hover:text-foreground',
                    'data-active:bg-selected data-active:font-semibold data-active:text-paper data-active:shadow-sm'
                  ),
                  value,
                })
                .children(value)
            )
          ),
        parts
          .panel({ element: h.div.class('rounded-xl'), value: selected })
          ?.children(panel)
      ),
  })
