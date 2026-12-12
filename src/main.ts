// Effect's CLI module and Bun runtime are still marked unstable.
// @effect-diagnostics unstableApiUsage:off
import { BunRuntime, BunServices } from '@effect/platform-bun'
import { Console, Effect, Layer } from 'effect'
import { Command } from 'effect/cli'

import { previewReport } from '#preview-report.ts'
import { PreviewServices } from '#services/live.ts'
import { PlanStore } from '#services/plan-store.ts'

const preview = Command.make('preview', {}, () =>
  previewReport.pipe(
    Effect.flatMap(Console.log),
    Effect.provide(
      PlanStore.layerFile.pipe(Layer.provideMerge(PreviewServices))
    )
  )
).pipe(
  Command.withDescription(
    'Show how remaining work fits the calendar and save the plan locally'
  )
)

Command.make('task-river').pipe(
  Command.withSubcommands([preview]),
  Command.run({ version: '0.1.0' }),
  Effect.provide(BunServices.layer),
  BunRuntime.runMain
)
