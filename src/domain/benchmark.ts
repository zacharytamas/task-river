import { plan } from '#domain/plan.ts'
import { assess } from '#domain/pressure.ts'
import {
  backlog,
  competing,
  disrupted,
  evening,
  fragmented,
  generatedWeek,
} from '#domain/scenarios.ts'

const scenarios = {
  competing,
  fragmented,
  disrupted,
  evening,
  mixed: generatedWeek(42, 100),
  backlog,
}
const samples = 25
for (const [name, input] of Object.entries(scenarios)) {
  const run = () => assess(input, plan(input))
  const pressure = run()
  const times = Array.from({ length: samples }, () => {
    const start = performance.now()
    run()
    return performance.now() - start
  }).toSorted((a, b) => a - b)
  const percentile = (fraction: number) =>
    times[Math.ceil(samples * fraction) - 1]?.toFixed(2)
  process.stdout.write(
    `${name} (${input.actions.length} tasks)  p50 ${percentile(0.5)} ms  p95 ${percentile(0.95)} ms  ${pressure.misses.length} misses  ${pressure.signal}\n`
  )
}
