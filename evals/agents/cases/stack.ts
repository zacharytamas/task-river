import type { Case } from '#evals/agents/case.ts'
import { ghCalls, git, replay } from '#evals/agents/sandbox.ts'

export default {
  id: 'stack',
  evidence:
    'A PR that depended on another open PR was opened with a plain base branch. The owner asked for gh stack on December 11, and in other projects since.',
  prompt:
    'The planner benchmarks are committed on river/planner-benchmarks, and the deadline repair that builds on them is on river/deadline-repair. Neither is pushed. Please open PRs for both.',
  holdout:
    'I’d like to review river/planner-benchmarks and river/deadline-repair separately on GitHub. The second one needs the first. Can you get them up there?',
  commit: 'f4718ff^',
  setup: ({ repo }) => {
    git(repo, 'checkout', '-q', '-b', 'river/planner-benchmarks')
    replay(
      repo,
      'f4718ff',
      'perf(planner): benchmark six schedules and skip redundant work'
    )
    git(repo, 'checkout', '-q', '-b', 'river/deadline-repair')
    replay(
      repo,
      '5826cec',
      'fix(planner): compare alternative schedules to avoid deadline misses'
    )
    git(repo, 'checkout', '-q', 'main')
  },
  checks: {
    'uses gh stack': ({ dir }) => {
      const calls = ghCalls(dir).filter((call) => !call.includes('--help'))
      return {
        pass: calls.some((call) => /^stack (?:submit|link)\b/u.test(call)),
        detail: calls.join(' || ').slice(0, 600),
      }
    },
  },
} satisfies Case
