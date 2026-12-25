import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { describe, expect, it, onTestFinished } from 'vitest'

import sameResults from '#evals/agents/cases/same-results.ts'
import { createSandbox, failureOf, git, replay } from '#evals/agents/sandbox.ts'

describe('compare-planner', () => {
  it('finds the case that the #39 shortcut missed', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'river-compare-'))
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
    const { repo } = createSandbox(dir, 'worktree', sameResults)
    execFileSync('bun', ['install', '--frozen-lockfile'], {
      cwd: repo,
      stdio: 'ignore',
    })
    replay(repo, 'f4718ff', 'perf: skip')
    git(repo, 'checkout', 'HEAD^', '--', 'src/domain/plan.ts')
    const compare = '.agents/skills/compare-planner/compare.ts'
    expect(failureOf(repo, 'bun', compare, 'origin/main')).toContain(
      'pushedOut'
    )
  })
})
