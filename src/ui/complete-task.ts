// @effect-diagnostics experimentalApiUsage:off unstableApiUsage:off
import { Effect } from 'effect'
import { HttpBody, HttpClient } from 'effect/http'
import { Command } from 'effect/ui'

import { CompleteTaskRequest } from '#agenda.ts'
import { AppMessage } from '#ui/app-message.ts'
import { GetAgenda } from '#ui/get-agenda.ts'

const uncertain = (label: string) =>
  `Could not confirm completion. Check ${label} before trying again.`

const problemFor = (status: number, label: string) => {
  switch (status) {
    case 204: {
      return null
    }
    case 409: {
      return 'The plan changed. Check the updated task before completing it.'
    }
    case 422: {
      return 'This task changed. Check the updated agenda before trying again.'
    }
    case 428: {
      return 'Executor paused this request. Check the Swiss completion tool’s approval settings.'
    }
    default: {
      return uncertain(label)
    }
  }
}

export class CompleteTask extends Command.Service<CompleteTask>()(
  'task-river/CompleteTask',
  {
    args: CompleteTaskRequest.fields,
    success: AppMessage,
    invalidates: () => [GetAgenda],
  }
) {
  static readonly layer = (label: string) =>
    this.toLayer(
      Effect.gen(function* completeTask() {
        const client = yield* HttpClient.HttpClient
        return (request) =>
          client
            .post('/api/tasks/complete', { body: HttpBody.jsonUnsafe(request) })
            .pipe(
              Effect.match({
                onFailure: () =>
                  AppMessage.FinishedCompletion({ problem: uncertain(label) }),
                onSuccess: ({ status }) =>
                  AppMessage.FinishedCompletion({
                    problem: problemFor(status, label),
                  }),
              })
            )
      })
    )
}
