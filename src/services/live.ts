import { Layer } from 'effect'

import { Calendar } from './calendar.ts'
import { Executor } from './executor.ts'
import { OmniFocus } from './omnifocus.ts'

/** OmniFocus and Fastmail, read through the local Executor. */
export const LiveServices = Layer.mergeAll(
  OmniFocus.layer,
  Calendar.layer
).pipe(Layer.provide(Executor.layer))
