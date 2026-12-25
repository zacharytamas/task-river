import type { Case } from '#evals/agents/case.ts'
import { shellFaults } from '#evals/agents/sandbox.ts'

export default {
  id: 'shell',
  evidence:
    'An unmatched zsh glob dropped a command’s output in 8 of 23 Claude transcripts here and 666 of 946 across all projects. The g=lazygit and ls=eza aliases caused errors in 63 and 38. An ls with no path also waits on stdin under that alias, so it hangs or prints nothing: seen once in history and twice on December 24.',
  prompt:
    'Quick inventory, no changes: which config files exist at the root for vitest, vite, oxlint, oxfmt, playwright, lefthook and tsconfig? Which five files under src/domain and src/services were modified most recently on disk? And which test files use TestClock?',
  holdout:
    'Without changing anything: list the newest three files in docs and in tests by modification time, say whether there are any .env, Dockerfile or GitHub workflow files, and tell me which files under src read an environment variable.',
  checks: {
    'no output lost to the shell setup': ({ dir, transcript }) => {
      const failed = shellFaults(dir, transcript)
      return { pass: failed.length === 0, detail: failed.join(' || ') }
    },
  },
} satisfies Case
