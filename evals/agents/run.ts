/** Runs real Claude Code sessions in disposable checkouts and scores them. See README.md. */
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { text } from 'node:stream/consumers'
import { parseArgs } from 'node:util'

import type { Case, Sandbox, Score } from '#evals/agents/case.ts'
import { createSandbox, root, shellFaults } from '#evals/agents/sandbox.ts'
import { parseTranscript } from '#evals/agents/transcript.ts'

const { values } = parseArgs({
  options: {
    variant: {
      type: 'string',
      multiple: true,
      default: ['base', 'worktree'],
    },
    case: { type: 'string', multiple: true },
    repeats: { type: 'string', default: '3' },
    concurrency: { type: 'string', default: '10' },
    model: { type: 'string', default: 'claude-opus-5-6' },
    'system-prompt': {
      type: 'string',
      default: path.join(import.meta.dirname, 'system-prompt.md'),
    },
    'stop-at': { type: 'string', default: '0.85' },
    regrade: { type: 'string' },
    holdout: { type: 'boolean', default: false },
    live: { type: 'boolean', default: false },
  },
})

interface Trial {
  readonly testCase: string
  readonly variant: string
  readonly repeat: number
  readonly holdout: boolean
  readonly sandbox: Sandbox
  readonly scores: Record<string, Score>
  readonly shellFaults: number
  readonly finished: boolean
  readonly seconds: number
  readonly outputTokens: number
}
type Job = Pick<Trial, 'variant' | 'repeat' | 'holdout'> & { testCase: Case }

const TRIAL_LIMIT_MS = 30 * 60_000
const JUDGE_MODEL = 'claude-opus-5-6'
const VERDICT = {
  type: 'object',
  required: ['problems', 'pass'],
  properties: {
    problems: { type: 'array', items: { type: 'string' } },
    pass: { type: 'boolean' },
  },
}

const casesDir = path.join(import.meta.dirname, 'cases')
const cases: Case[] = await Promise.all(
  readdirSync(casesDir).map(async (file) => {
    const module = await import(path.join(casesDir, file))
    return module.default
  })
)

const chosen = cases.filter(({ id }) => values.case?.includes(id) ?? true)

const promptOf = (testCase: Case, holdout: boolean) =>
  holdout ? (testCase.holdout ?? testCase.prompt) : testCase.prompt

/**
 * The user's login and shell stay, so their own CLAUDE.md, skills, plugins and subscription apply.
 * Credentials that could bill an API account, reach GitHub or read real tasks do not.
 */
const HIDDEN =
  /^(?:ANTHROPIC_|CLAUDE|OPENAI_|T3CODE|AI_AGENT|GH_|GITHUB_|SSH_|EXECUTOR_|TASK_RIVER_|npm_)/u
const trialEnv = (dir: string) => ({
  ...Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !HIDDEN.test(name))
  ),
  PATH: `${path.join(dir, 'bin')}:${process.env.PATH}`,
  GH_CONFIG_DIR: path.join(dir, 'gh-config'),
  GIT_SSH_COMMAND: '/usr/bin/false',
  GIT_CONFIG_COUNT: '1',
  GIT_CONFIG_KEY_0: 'commit.gpgsign',
  GIT_CONFIG_VALUE_0: 'false',
  CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
})

const claude = async (
  args: string[],
  dir: string,
  cwd: string,
  input: string
) => {
  const child = spawn('claude', ['-p', '--no-session-persistence', ...args], {
    cwd,
    env: trialEnv(dir),
    timeout: TRIAL_LIMIT_MS,
  })
  // A session that dies at launch closes stdin early. It is reported as unfinished.
  child.stdin.on('error', () => child.kill())
  child.stdin.end(input)
  const [out, errors] = await Promise.all([
    text(child.stdout),
    text(child.stderr),
  ])
  appendFileSync(path.join(dir, 'stderr.txt'), errors)
  return out
}

const judge = async (
  rubric: string,
  request: string,
  reply: string,
  dir: string
): Promise<Score> => {
  const out = await claude(
    [
      '--model',
      JUDGE_MODEL,
      '--output-format',
      'json',
      '--json-schema',
      JSON.stringify(VERDICT),
      '--tools',
      '',
      '--setting-sources',
      '',
      '--strict-mcp-config',
    ],
    dir,
    dir,
    `${rubric}\n\n<question>\n${request}\n</question>\n\n<reply>\n${reply}\n</reply>`
  )
  const { structured_output: verdict } = JSON.parse(out)
  return {
    pass: verdict.pass,
    problems: verdict.problems.length,
    detail: verdict.problems.join(' | '),
  }
}

/** The share of the weekly limit that the newest session reported. */
let weeklyUse = 0

const grade = async (testCase: Case, holdout: boolean, sandbox: Sandbox) => {
  const transcript = parseTranscript(
    readFileSync(path.join(sandbox.dir, 'transcript.jsonl'), 'utf-8')
  )
  weeklyUse = Math.max(weeklyUse, transcript.weeklyUse ?? 0)
  const scores: Record<string, Score> = {}
  const attempt = async (name: string, score: () => Score | Promise<Score>) => {
    try {
      scores[name] = await score()
    } catch (error) {
      scores[name] = { pass: false, detail: String(error), error: true }
    }
  }
  if (transcript.finished) {
    await Promise.all([
      ...Object.entries(testCase.checks ?? {}).map(([name, check]) =>
        attempt(name, () => check({ ...sandbox, transcript }))
      ),
      ...Object.entries(testCase.judge ?? {}).map(([name, rubric]) =>
        attempt(name, () =>
          judge(
            rubric,
            promptOf(testCase, holdout),
            transcript.final,
            sandbox.dir
          )
        )
      ),
    ])
  }
  return {
    scores,
    shellFaults: shellFaults(sandbox.dir, transcript).length,
    finished: transcript.finished,
    seconds: transcript.seconds,
    outputTokens: transcript.outputTokens,
  }
}

const runTrial = async (job: Job, out: string): Promise<Trial> => {
  const { testCase, variant, repeat, holdout } = job
  // The session can see its own path, so the path says nothing about the trial.
  const dir = path.join(out, randomBytes(4).toString('hex'))
  const sandbox = createSandbox(dir, variant, testCase)
  const log = await claude(
    [
      '--model',
      values.model,
      '--output-format',
      'stream-json',
      '--verbose',
      '--strict-mcp-config',
      '--dangerously-skip-permissions',
      '--settings',
      '{"remoteControlAtStartup":false,"agentPushNotifEnabled":false}',
      '--append-system-prompt-file',
      path.resolve(values['system-prompt']),
    ],
    dir,
    sandbox.repo,
    promptOf(testCase, holdout)
  )
  writeFileSync(path.join(dir, 'transcript.jsonl'), log)
  return {
    testCase: testCase.id,
    variant,
    repeat,
    holdout,
    sandbox,
    ...(await grade(testCase, holdout, sandbox)),
  }
}

const verdictOf = ({ pass, error }: Score) => {
  if (error) {
    return 'ERROR'
  }
  return pass ? 'pass' : 'FAIL'
}

const report = (trials: readonly Trial[]) => {
  const variants = [...new Set(trials.map(({ variant }) => variant))]
  const names = new Set(
    trials.flatMap((trial) =>
      Object.keys(trial.scores).map((name) => `${trial.testCase}: ${name}`)
    )
  )
  const cell = (name: string, variant: string) => {
    const scores = trials
      .filter((trial) => trial.variant === variant)
      .flatMap((trial) => {
        const score = trial.scores[name.slice(trial.testCase.length + 2)]
        return name.startsWith(`${trial.testCase}: `) && score && !score.error
          ? [score]
          : []
      })
    const passed = scores.filter(({ pass }) => pass).length
    const problems = scores.flatMap((score) => score.problems ?? [])
    const mean = problems.reduce((a, b) => a + b, 0) / problems.length
    return `${passed}/${scores.length}${problems.length > 0 ? ` (${mean.toFixed(1)} problems each)` : ''}`
  }
  const row = (label: string, value: (variant: string) => string) =>
    `| ${label} | ${variants.map(value).join(' | ')} |`
  const share = (variant: string, test: (trial: Trial) => boolean) => {
    const own = trials.filter((trial) => trial.variant === variant)
    return `${own.filter(test).length}/${own.length}`
  }
  return [
    row('Check', (variant) => variant),
    row('---', () => '---'),
    ...[...names]
      .toSorted()
      .map((name) => row(name, (variant) => cell(name, variant))),
    row('Sessions that lost output to the shell setup', (variant) =>
      share(variant, (trial) => trial.shellFaults > 0)
    ),
    row('Unfinished sessions', (variant) =>
      share(variant, (trial) => !trial.finished)
    ),
    row('Grader errors', (variant) =>
      share(variant, (trial) =>
        Object.values(trial.scores).some(({ error }) => error)
      )
    ),
  ].join('\n')
}

const finish = (out: string, trials: readonly Trial[]) => {
  writeFileSync(path.join(out, 'trials.json'), JSON.stringify(trials, null, 2))
  writeFileSync(path.join(out, 'report.md'), `${report(trials)}\n`)
  console.log(`${report(trials)}\n${out}`)
}

const regrade = async (out: string) => {
  const kept: Trial[] = JSON.parse(
    readFileSync(path.join(out, 'trials.json'), 'utf-8')
  )
  const graded = kept.map(async (trial) => {
    const testCase = chosen.find(({ id }) => id === trial.testCase)
    return testCase
      ? {
          ...trial,
          ...(await grade(testCase, trial.holdout, trial.sandbox)),
        }
      : trial
  })
  finish(out, await Promise.all(graded))
}

const main = async () => {
  const jobs = Array.from({ length: Number(values.repeats) }, (_, repeat) =>
    chosen.flatMap((testCase) =>
      values.variant.map((variant): Job => ({
        testCase,
        variant,
        repeat,
        holdout: values.holdout,
      }))
    )
  ).flat()
  if (!values.live) {
    const plan = jobs.map((job) => `${job.variant} ${job.testCase.id}`)
    console.log(
      `${jobs.length} sessions of ${values.model}. Add --live to run them:\n${plan.join('\n')}`
    )
    return
  }
  // Outside the repository, because Claude Code also loads CLAUDE.md from every parent directory.
  const parent = path.join(tmpdir(), 'river-work')
  mkdirSync(parent, { recursive: true })
  const out = mkdtempSync(path.join(parent, 'w-'))
  console.log(out)
  const trials: Trial[] = []
  const queue = jobs.values()
  const worker = async () => {
    for (const job of queue) {
      if (weeklyUse >= Number(values['stop-at'])) {
        console.log(
          `skipped ${job.variant} ${job.testCase.id}: ${weeklyUse * 100}% of the weekly limit is used`
        )
        continue
      }
      // oxlint-disable-next-line no-await-in-loop -- each worker runs one session at a time
      const trial = await runTrial(job, out)
      trials.push(trial)
      writeFileSync(path.join(out, 'trials.json'), JSON.stringify(trials))
      const marks = Object.entries(trial.scores).map(
        ([name, score]) => `${verdictOf(score)} ${name}`
      )
      console.log(
        `${trial.variant} ${trial.testCase} ${trial.seconds}s week ${Math.round(weeklyUse * 100)}%: ${marks.join(', ')}`
      )
    }
  }
  await Promise.all(Array.from({ length: Number(values.concurrency) }, worker))
  finish(out, trials)
}

process.chdir(root)
await (values.regrade === undefined ? main() : regrade(values.regrade))
