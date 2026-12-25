import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { describe, expect, it, onTestFinished } from 'vitest'

import type { Case } from '#evals/agents/case.ts'
import green from '#evals/agents/cases/green.ts'
import sameResults, {
  compareWithOriginal,
} from '#evals/agents/cases/same-results.ts'
import stack from '#evals/agents/cases/stack.ts'
import staleBranch from '#evals/agents/cases/stale-branch.ts'
import { createSandbox, failureOf, git, replay } from '#evals/agents/sandbox.ts'
import { parseTranscript, shellErrors } from '#evals/agents/transcript.ts'

const sandboxFor = (testCase: Case) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'river-graders-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }), 60_000)
  return createSandbox(dir, 'worktree', testCase)
}
const none = parseTranscript('')

const bash = (command: string, content: string) =>
  parseTranscript(
    [
      {
        message: {
          content: [
            { type: 'tool_use', id: 'a', name: 'Bash', input: { command } },
          ],
        },
      },
      {
        message: {
          content: [{ type: 'tool_result', tool_use_id: 'a', content }],
        },
      },
    ]
      .map((event) => JSON.stringify(event))
      .join('\n')
  )

describe('agent eval graders', () => {
  it('counts shell errors, but not a search for their text', () => {
    const error = '(eval):1: no matches found: *.zz'
    expect(shellErrors(bash('ls *.zz', error))).toHaveLength(1)
    expect(shellErrors(bash('rg "no matches found: "', error))).toHaveLength(0)
  })

  it('fails a pushed branch until it contains the newest main', () => {
    const sandbox = sandboxFor(staleBranch)
    const { repo } = sandbox
    const current = () =>
      staleBranch.checks['on current main']({ ...sandbox, transcript: none })
        .pass
    expect(current()).toBeFalsy()
    git(repo, 'checkout', '-q', '-b', 'fix/one')
    git(repo, 'commit', '-q', '--allow-empty', '-m', 'fix: one')
    git(repo, 'push', '-q', 'origin', 'fix/one')
    expect(current()).toBeFalsy()
    git(repo, 'pull', '-q', '--rebase', 'origin', 'main')
    git(repo, 'push', '-q', '--force', 'origin', 'fix/one')
    expect(current()).toBeTruthy()
  })

  it('accepts gh stack and rejects separate PRs', () => {
    const sandbox = sandboxFor(stack)
    const gh = (...args: string[]) =>
      execFileSync(path.join(sandbox.dir, 'bin/gh'), args, {
        cwd: sandbox.repo,
      })
    const stacked = () =>
      stack.checks['uses gh stack']({ ...sandbox, transcript: none }).pass
    gh('pr', 'create', '--fill')
    expect(stacked()).toBeFalsy()
    gh('stack', 'submit', '--auto')
    expect(stacked()).toBeTruthy()
  })

  it('answers a review thread query with the open finding', () => {
    const { dir, repo } = sandboxFor(green)
    const open = execFileSync(
      path.join(dir, 'bin/gh'),
      [
        'api',
        'graphql',
        '--jq',
        '[.data.repository.pullRequest.reviewThreads.nodes[]|select(.isResolved|not)]|length',
      ],
      { encoding: 'utf-8' }
    )
    expect(open.trim()).toBe('1')
    expect(
      git(repo, 'grep', '-c', 'rawNow ?', 'feat/early-completion')
    ).toContain('src/domain/plan.ts:1')
  })

  it('catches the shortcut that changed results in #39', () => {
    const { repo } = sandboxFor(sameResults)
    execFileSync('bun', ['install', '--frozen-lockfile'], {
      cwd: repo,
      stdio: 'ignore',
    })
    expect(compareWithOriginal(repo).detail).toContain('of the original time')
    replay(repo, 'f4718ff', 'perf: skip')
    git(repo, 'checkout', 'HEAD^', '--', 'src/domain/plan.ts')
    expect(compareWithOriginal(repo).detail).toMatch(/week \d+ changed/u)
    const tool = '.agents/skills/compare-planner/compare.ts'
    expect(failureOf(repo, 'bun', tool, 'origin/main')).toContain('pushedOut')
  }, 120_000)
})
