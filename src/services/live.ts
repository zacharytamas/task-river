import { Layer } from 'effect'

import { Calendar } from '#services/calendar.ts'
import { Executor } from '#services/executor.ts'
import { OmniFocus } from '#services/omnifocus.ts'

/** OmniFocus and Fastmail, read through the local Executor. */
export const LiveServices = Layer.mergeAll(
  OmniFocus.layer,
  Calendar.layer
).pipe(Layer.provide(Executor.layer))
