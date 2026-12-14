import { scheduleCatalog } from '#domain/schedule.ts'
import definitions from '#schedules.json'

export const defaultSchedules = scheduleCatalog(definitions)
