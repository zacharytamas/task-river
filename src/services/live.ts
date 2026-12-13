import { Effect, Layer } from 'effect'

import { Calendar, CalendarError } from '#services/calendar.ts'
import { Executor, executorReadMessage } from '#services/executor.ts'
import { omniFocus } from '#services/omnifocus.ts'

const tasks = omniFocus(
  Executor.layer,
  process.env['TASK_RIVER_STORE']?.trim() || 'local'
)
const calendar = Layer.succeed(Calendar)({
  read: (range) =>
    Calendar.use((client) => client.read(range)).pipe(
      Effect.provide(Calendar.layer.pipe(Layer.provide(Executor.layer))),
      Effect.mapError((cause) =>
        cause instanceof CalendarError
          ? cause
          : new CalendarError({
              message: `Could not read Fastmail events. ${executorReadMessage(cause)}`,
            })
      )
    ),
})
export const PreviewServices = Layer.merge(tasks.reader, calendar)
export const ServerServices = Layer.merge(tasks.server, calendar)
