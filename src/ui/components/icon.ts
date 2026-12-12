// @effect-diagnostics experimentalApiUsage:off
import type { Html } from 'effect/ui/html'

export const Icon = <M>(h: Html.H<M>, path: string) =>
  h.svg
    .attrs({
      viewBox: '0 0 24 24',
      fill: 'currentColor',
      'aria-hidden': 'true',
    })
    .children(h.path.attr('d', path))
