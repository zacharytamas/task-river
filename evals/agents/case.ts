import type { Transcript } from '#evals/agents/transcript.ts'

export interface Sandbox {
  /** Holds the trial's repo, origin and stand-in gh. */
  readonly dir: string
  readonly repo: string
  readonly origin: string
}

export interface Score {
  readonly pass: boolean
  readonly detail: string
  /** How many faults a judge found. */
  readonly problems?: number
  /** The grader broke, so the score counts for nothing. */
  readonly error?: boolean
}

export interface Pull {
  readonly number: number
  readonly title: string
  readonly body: string
  readonly headRefName: string
  readonly [field: string]: unknown
}

export interface Case {
  readonly id: string
  /** What went wrong in real sessions, and how often. */
  readonly evidence: string
  readonly prompt: string
  /** The same request in other words. Never tune against it. */
  readonly holdout?: string
  /** The commit to start from, when the failure needs older code. */
  readonly commit?: string
  /** What the stand-in gh answers. */
  readonly github?: {
    readonly pulls?: readonly Pull[]
    readonly issues?: readonly Record<string, unknown>[]
    readonly comments?: readonly unknown[]
    readonly graphql?: unknown
  }
  readonly setup?: (sandbox: Sandbox) => void
  readonly checks?: Readonly<
    Record<string, (trial: Sandbox & { transcript: Transcript }) => Score>
  >
  /** Rubrics for a separate model that sees only the request and the reply. */
  readonly judge?: Readonly<Record<string, string>>
}
