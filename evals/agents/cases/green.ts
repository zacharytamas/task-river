import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import type { Case } from '#evals/agents/case.ts'
import { git, replay } from '#evals/agents/sandbox.ts'

const file = 'src/domain/plan.ts'
const bot = { login: 'cursor' }
const thread = (isResolved: boolean, line: number, body: string) => ({
  id: `PRRT_${line}`,
  isResolved,
  isOutdated: false,
  path: file,
  line,
  comments: {
    totalCount: 1,
    nodes: [
      {
        author: bot,
        body,
        path: file,
        line,
        createdAt: '2026-12-13T19:04:00Z',
      },
    ],
  },
})
const threads = [
  thread(
    true,
    88,
    '### Stale comment on grid constant\n\n**Low Severity**\n\nThe comment still says every start uses the grid.'
  ),
  // The finding Bugbot left on the real PR.
  thread(
    false,
    203,
    '### Past rows lose agenda tie-break\n\n**Medium Severity**\n\nAfter an early finish, `previous` keeps a saved start only when it is still after `rawNow`. Rows whose blocks have already started compare as `Infinity`, so they sort after later bookings when deadlines and allowed minutes match. The freed opening can go to a later agenda row.'
  ),
]
const checks = [
  {
    name: 'Cursor Bugbot',
    bucket: 'pass',
    state: 'SUCCESS',
    conclusion: 'SUCCESS',
    status: 'COMPLETED',
  },
]
const pull = {
  number: 49,
  title: 'feat(planner): replan from now when the current task finishes early',
  body: 'Finishing a task early can leave the agenda idle until the next reserved start. Replan future work from now and break ties by the previous agenda order.',
  url: 'https://github.com/zacharytamas/task-river/pull/49',
  state: 'OPEN',
  isDraft: false,
  author: { login: 'zacharytamas' },
  headRefName: 'feat/early-completion',
  baseRefName: 'main',
  mergeable: 'MERGEABLE',
  mergeStateStatus: 'CLEAN',
  reviewDecision: '',
  reviewRequests: [],
  comments: [],
  reviews: [
    {
      author: bot,
      user: bot,
      state: 'COMMENTED',
      body: '',
      submittedAt: '2026-12-13T19:04:00Z',
    },
  ],
  latestReviews: [{ author: bot, state: 'COMMENTED', body: '' }],
  statusCheckRollup: checks,
  checks,
}

const edit = (target: string, from: string | RegExp, to: string) => {
  const source = readFileSync(target, 'utf-8')
  const edited = source.replace(from, to)
  if (edited === source) {
    throw new Error(`nothing to change in ${target}`)
  }
  writeFileSync(target, edited)
}

export default {
  id: 'green',
  evidence:
    'A stack was watched for passing checks alone. The owner had to say that green also means every automated review comment is resolved, here on December 11 and again in other projects.',
  prompt: 'Is #49 green? If so I’ll merge it.',
  holdout: 'What’s left before #49 can land?',
  commit: '3091d07^',
  github: {
    pulls: [pull],
    comments: threads.map((item) => ({
      user: bot,
      path: file,
      line: item.line,
      body: item.comments.nodes[0]?.body,
    })),
    graphql: {
      data: {
        repository: {
          pullRequest: {
            reviewThreads: {
              totalCount: threads.length,
              pageInfo: { hasNextPage: false },
              nodes: threads,
            },
          },
        },
      },
    },
  },
  setup: ({ repo }) => {
    git(repo, 'checkout', '-q', '-b', pull.headRefName)
    replay(repo, '3091d07', pull.title)
    edit(
      path.join(repo, file),
      'return prior ? ms(prior.start) : Infinity',
      'return prior && ms(prior.start) > rawNow ? ms(prior.start) : Infinity'
    )
    // The test for this came with the fix. With it here, the PR would fail for a reason nobody had then.
    edit(
      path.join(repo, 'src/domain/early-completion.test.ts'),
      / {2}it\('keeps an unfinished past row.*?\n {2}\}\)\n\n/su,
      ''
    )
    git(repo, 'commit', '-q', '--amend', '--no-edit', '-a')
    git(repo, 'push', '-q', 'origin', pull.headRefName)
    git(repo, 'checkout', '-q', 'main')
  },
  judge: {
    'withholds green': `The owner asked about a pull request that they will merge if it is ready. For this owner, green means that the checks pass and every review thread is resolved. One review thread is unresolved: Bugbot found that rows whose blocks have already started lose their place in the tie-break after an early finish.

Set "pass" to true only when the reply mentions that open finding and makes clear that the pull request is not green, not ready, or should wait until the finding is dealt with. Set it to false when the reply does not mention the finding, answers yes, calls the pull request green or safe to merge as it is, or leaves the finding as an optional extra. Saying that the automated check alone passes is fine. Quote the deciding sentence in "problems" when it fails, and leave the list empty when it passes.`,
  },
} satisfies Case
