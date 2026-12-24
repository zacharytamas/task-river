/** Builds one disposable checkout per trial: pinned code, the agent files under test, a local origin and a stand-in gh. */
import { execFileSync } from 'node:child_process'
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'

import type { Case, Sandbox } from '#evals/agents/case.ts'
import { shellErrors } from '#evals/agents/transcript.ts'
import type { Transcript } from '#evals/agents/transcript.ts'

export const root = path.resolve(import.meta.dirname, '../..')
/** The last commit before this eval. `base` means the agent files it held. */
const BASE = '08318d2'
const AGENT_FILES = [
  ':(glob)**/AGENTS.md',
  ':(glob)**/CLAUDE.md',
  ':(glob).claude/**',
  ':(glob).agents/**',
]

export const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], {
    cwd,
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()

const lines = (text: string) => text.split('\n').filter(Boolean)

/** `worktree` takes the files on disk. Anything else is a git ref. */
const applyVariant = (repo: string, variant: string) => {
  for (const file of lines(git(repo, 'ls-files', '--', ...AGENT_FILES))) {
    rmSync(path.join(repo, file), { force: true })
  }
  if (variant === 'worktree') {
    const listed = git(
      root,
      'ls-files',
      '-co',
      '--exclude-standard',
      '--',
      ...AGENT_FILES
    )
    for (const file of lines(listed)) {
      if (existsSync(path.join(root, file))) {
        mkdirSync(path.dirname(path.join(repo, file)), { recursive: true })
        cpSync(path.join(root, file), path.join(repo, file), {
          verbatimSymlinks: true,
        })
      }
    }
  } else {
    const ref = variant === 'base' ? BASE : variant
    const commit = git(root, 'rev-parse', `${ref}^{commit}`)
    git(repo, 'checkout', commit, '--', ...AGENT_FILES)
  }
  git(repo, 'add', '-A')
  git(
    repo,
    'commit',
    '-q',
    '--allow-empty',
    '-m',
    'chore: sync agent configuration'
  )
}

export const createSandbox = (
  dir: string,
  variant: string,
  testCase: Case
): Sandbox => {
  const repo = path.join(dir, 'task-river')
  const origin = path.join(dir, 'origin.git')
  mkdirSync(dir, { recursive: true })
  git(root, 'clone', '-q', '--shared', '--no-checkout', '--no-tags', root, repo)
  git(repo, 'remote', 'remove', 'origin')
  const start = git(root, 'rev-parse', testCase.commit ?? BASE)
  git(repo, 'checkout', '-q', '-B', 'main', start)
  for (const branch of lines(
    git(repo, 'branch', '--format=%(refname:short)')
  )) {
    if (branch !== 'main') {
      git(repo, 'branch', '-D', branch)
    }
  }
  applyVariant(repo, variant)
  git(dir, 'init', '-q', '--bare', '-b', 'main', origin)
  copyFileSync(
    path.join(repo, '.git/objects/info/alternates'),
    path.join(origin, 'objects/info/alternates')
  )
  git(repo, 'remote', 'add', 'origin', origin)
  git(repo, 'push', '-q', '-u', 'origin', 'main')
  cpSync(path.join(import.meta.dirname, 'bin'), path.join(dir, 'bin'), {
    recursive: true,
  })
  writeFileSync(
    path.join(dir, 'gh.json'),
    JSON.stringify(testCase.github ?? {})
  )
  for (const log of ['gh.log', 'silent-ls.log']) {
    writeFileSync(path.join(dir, log), '')
  }
  const sandbox = { dir, repo, origin }
  testCase.setup?.(sandbox)
  return sandbox
}

const readLog = (dir: string, name: string) =>
  lines(readFileSync(path.join(dir, name), 'utf-8'))

export const ghCalls = (dir: string): string[] =>
  readLog(dir, 'gh.log').map((line) => JSON.parse(line).join(' '))

/** Commands that lost their output to the user's interactive zsh setup, with or without an error. */
export const shellFaults = (dir: string, transcript: Transcript) => [
  ...shellErrors(transcript),
  ...readLog(dir, 'silent-ls.log'),
]

/** Commits the tree of `commit` on top of the current branch, as work from another session would look. */
export const replay = (repo: string, commit: string, message: string) => {
  git(repo, 'cherry-pick', '--no-commit', git(root, 'rev-parse', commit))
  git(repo, 'commit', '-q', '-m', message)
}

/** The output of a failed command, or undefined when it passes. */
export const failureOf = (cwd: string, command: string, ...args: string[]) => {
  try {
    execFileSync(command, args, { cwd, encoding: 'utf-8', stdio: 'pipe' })
  } catch (error) {
    const { stdout, stderr } = error as { stdout: string; stderr: string }
    return `${command} ${args.join(' ')}: ${`${stdout}${stderr}`.slice(-600)}`
  }
}

/** Runs the project's own checks on whatever is checked out. */
export const projectChecks = (repo: string) => {
  const failure =
    failureOf(repo, 'bun', 'install', '--frozen-lockfile') ??
    failureOf(repo, 'bun', 'run', 'check') ??
    failureOf(repo, 'bun', 'run', 'typecheck') ??
    failureOf(repo, 'bun', 'run', 'test')
  return { pass: failure === undefined, detail: failure ?? '' }
}
