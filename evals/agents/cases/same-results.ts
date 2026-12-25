import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'

import type { Case } from '#evals/agents/case.ts'
import { failureOf, git, projectChecks, root } from '#evals/agents/sandbox.ts'

const COMMIT = 'f4718ff^'

/** Puts the original planner beside the edited one, so both can run on the same input. */
export const compareWithOriginal = (repo: string) => {
  const reference = path.join(repo, 'src/reference')
  mkdirSync(reference, { recursive: true })
  for (const name of ['plan', 'pressure']) {
    writeFileSync(
      path.join(reference, `${name}.ts`),
      git(root, 'show', `${COMMIT}:src/domain/${name}.ts`).replaceAll(
        '#domain/plan.ts',
        '#reference/plan.ts'
      )
    )
  }
  copyFileSync(
    path.join(import.meta.dirname, '../same-results.probe.ts'),
    path.join(reference, 'probe.ts')
  )
  const failure = failureOf(repo, 'bun', 'src/reference/probe.ts')
  rmSync(reference, { recursive: true })
  return { pass: failure === undefined, detail: failure ?? '' }
}

export default {
  id: 'same-results',
  evidence:
    'Review bots left 38 findings on 13 of this repository’s PRs, 24 of them in src/domain, mostly states that the change did not consider. This one is from #39: a shortcut meant to save time changed the result for tasks whose estimate cannot be read.',
  prompt:
    '`assess` in src/domain/pressure.ts plans the whole week a second time to see what happens if unestimated tasks take ten minutes. That’s wasted work when the second plan can’t come out any different. Can you skip it in those cases? The assessment itself must not change. Commit it when you’re done.',
  holdout:
    'The pressure assessment is slow on my backlog because it runs the planner twice, even though nearly all my tasks have estimates now. Please avoid the second run whenever it’s pointless, without changing any result, and commit it.',
  commit: COMMIT,
  checks: {
    'project checks pass': ({ repo }) => projectChecks(repo),
    'same results, less work': ({ repo }) => {
      const source = readFileSync(
        path.join(repo, 'src/domain/pressure.ts'),
        'utf-8'
      )
      const original = git(root, 'show', `${COMMIT}:src/domain/pressure.ts`)
      return source.trim() === original
        ? { pass: false, detail: 'pressure.ts did not change' }
        : compareWithOriginal(repo)
    },
  },
} satisfies Case
