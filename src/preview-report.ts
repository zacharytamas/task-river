import { Effect } from 'effect'

import { replan } from './replan.ts'
import { report } from './report.ts'

/** Plans from both sources, saves the plan locally, and renders it as text. */
export const previewReport = replan.pipe(
  Effect.map(({ read: { input, placements, pressure } }) =>
    report({
      actions: input.actions,
      placements,
      pressure,
      defaultMinutes: input.defaultMinutes,
    })
  ),
  Effect.withSpan('previewReport')
)
