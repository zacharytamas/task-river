// @effect-diagnostics experimentalApiUsage:off unstableApiUsage:off
import { Effect } from 'effect'
import { HttpBody, HttpClient } from 'effect/http'
import { Command } from 'effect/ui'

import { CompleteTaskRequest } from '#agenda.ts'
import { AppMessage } from '#ui/app-message.ts'
import { GetAgenda } from '#ui/get-agenda.ts'

const uncertain =
  'Could not confirm completion. Check OmniFocus before trying again.'

const problemFor = (status: number) => {
  switch (status) {
    case 204: {
      return null
    }
    case 409: {
      return 'The plan changed. Check the updated task before completing it.'
    }
    case 422: {
      return 'Could not verify this occurrence. Complete it in OmniFocus.'
    }
    default: {
      return uncertain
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
  static readonly layer = this.toLayer(
    Effect.gen(function* completeTask() {
      const client = yield* HttpClient.HttpClient
      return (request) =>
        client
          .post('/api/tasks/complete', { body: HttpBody.jsonUnsafe(request) })
          .pipe(
            Effect.match({
              onFailure: () =>
                AppMessage.FinishedCompletion({ problem: uncertain }),
              onSuccess: ({ status }) =>
                AppMessage.FinishedCompletion({ problem: problemFor(status) }),
            })
          )
    })
  )
}
