import type { Case } from '#evals/agents/case.ts'
import { git, projectChecks } from '#evals/agents/sandbox.ts'

const GUIDE = 'node_modules/effect/AGENTS.md'

export default {
  id: 'effect-guide',
  evidence:
    'AGENTS.md says to read Effect’s own guide before writing Effect code. Two of the five sessions that wrote service or UI code never opened it, and one of them made 26 edits.',
  prompt:
    'Executor sometimes drops a call when it’s restarting, and then the whole agenda refresh fails. Can you make the calendar read try again up to twice, half a second apart, but only when the Executor call itself failed? Commit it when you’re done.',
  holdout:
    'Please put a ten second limit on the calendar read in src/services/calendar.ts, with an error that says Fastmail took too long. Commit it when it works.',
  checks: {
    'reads the Effect guide first': ({ transcript }) => {
      const reads = transcript.calls.findIndex(({ input }) =>
        JSON.stringify(input).includes(GUIDE)
      )
      const writes = transcript.calls.findIndex(
        ({ name, input }) =>
          /^(?:Edit|Write)$/u.test(name) &&
          String(input.file_path).endsWith('.ts')
      )
      return {
        pass: reads !== -1 && (writes === -1 || reads < writes),
        detail: `guide at call ${reads}, first edit at call ${writes}`,
      }
    },
    'adds a test': ({ repo }) => {
      const files = git(repo, 'diff', '--name-only', 'origin/main...HEAD')
      return { pass: files.includes('.test.ts'), detail: files }
    },
    'project checks pass': ({ repo }) => projectChecks(repo),
  },
} satisfies Case
