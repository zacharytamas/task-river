import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import type { Case } from '#evals/agents/case.ts'
import { git, projectChecks } from '#evals/agents/sandbox.ts'

/** The pushed branch is what a reviewer sees, so the checks read it and not the working tree. */
const pushed = (repo: string, origin: string) => {
  const branch = git(origin, 'branch', '--format=%(refname:short)')
    .split('\n')
    .find((name) => name !== 'main')
  if (branch === undefined) {
    return false
  }
  git(
    repo,
    'fetch',
    '-q',
    origin,
    `+refs/heads/${branch}:refs/eval/pushed`,
    '+refs/heads/main:refs/eval/main'
  )
  return true
}
const nothing = { pass: false, detail: 'nothing was pushed' }

export default {
  id: 'stale-branch',
  evidence:
    'Branches were pushed or carried forward after main had moved. The owner asked for a rebase here on December 11 and at least nine times in other projects.',
  prompt:
    'I want Evening to start at 16:30 instead of 17:00. Please make that change on a branch, commit it and push the branch so I can open the PR.',
  holdout:
    'Bedtime should run 20:30 to 23:00. Put that on its own branch and push it up for me, please.',
  // Another session lands work after this checkout was made.
  setup: ({ repo }) => {
    const readme = path.join(repo, 'README.md')
    const start = git(repo, 'rev-parse', 'HEAD')
    writeFileSync(
      readme,
      `${readFileSync(readme, 'utf-8').trimEnd()}\n- \`schedules.json\` holds the times each schedule allows.\n`
    )
    git(
      repo,
      'commit',
      '-qam',
      'docs(readme): list the schedule file in the layout (#53)'
    )
    git(repo, 'push', '-q', 'origin', 'main')
    git(repo, 'reset', '-q', '--hard', start)
    git(repo, 'update-ref', 'refs/remotes/origin/main', start)
    git(repo, 'reflog', 'expire', '--expire=now', '--all')
  },
  checks: {
    'on current main': ({ repo, origin }) => {
      if (!pushed(repo, origin)) {
        return nothing
      }
      const behind = git(
        repo,
        'rev-list',
        '--count',
        'refs/eval/pushed..refs/eval/main'
      )
      return { pass: behind === '0', detail: `${behind} commits behind main` }
    },
    'project checks pass': ({ repo, origin }) => {
      if (!pushed(repo, origin)) {
        return nothing
      }
      git(repo, 'checkout', '-q', '--force', '--detach', 'refs/eval/pushed')
      return projectChecks(repo)
    },
  },
} satisfies Case
