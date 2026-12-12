// @effect-diagnostics experimentalApiUsage:off unstableApiUsage:off
import { Effect, Schema } from 'effect'
import { HttpBody, HttpClient } from 'effect/http'
import { Command, UiSchema } from 'effect/ui'

import { CompleteTaskRequest } from '#agenda.ts'
import { GetAgenda } from '#ui/get-agenda.ts'

export const TaskMessage = UiSchema.TaggedEnum({
  ClickedComplete: CompleteTaskRequest.fields,
  FinishedCompletion: { problem: Schema.NullOr(Schema.String) },
})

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
    success: TaskMessage,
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
                TaskMessage.FinishedCompletion({ problem: uncertain }),
              onSuccess: ({ status }) =>
                TaskMessage.FinishedCompletion({ problem: problemFor(status) }),
            })
          )
    })
  )
}
