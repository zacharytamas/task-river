import { Context } from 'effect'

import type { ScheduleCatalog } from '#domain/schedule.ts'
import { scheduleCatalog } from '#domain/schedule.ts'
import definitions from '#schedules.json'

export const Schedules = Context.Reference<ScheduleCatalog>(
  'task-river/Schedules',
  { defaultValue: () => scheduleCatalog(definitions) }
)
