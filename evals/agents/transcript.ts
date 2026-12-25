/** Reads the parts of a `claude -p --output-format stream-json` log that the graders need. */
export interface Call {
  readonly name: string
  readonly input: Readonly<Record<string, unknown>>
  output: string
}

export interface Transcript {
  readonly calls: readonly Call[]
  readonly final: string
  readonly finished: boolean
  readonly seconds: number
  readonly outputTokens: number
  /** The share of the weekly subscription limit used so far, from 0 to 1. */
  readonly weeklyUse: number | undefined
}

const parseLine = (line: string) => {
  try {
    return JSON.parse(line)
  } catch {
    // A session killed at its time limit leaves a partial last line.
  }
}

const weeklyUseOf = (event: ReturnType<typeof parseLine>): number | undefined =>
  event?.rate_limit_info?.unifiedWindows?.seven_day?.utilization

export const parseTranscript = (text: string): Transcript => {
  const calls: Call[] = []
  const byId = new Map<string, Call>()
  const addBlock = (block: Record<string, unknown>) => {
    if (block.type === 'tool_use') {
      const call = {
        name: String(block.name),
        input: block.input as Call['input'],
        output: '',
      }
      calls.push(call)
      byId.set(String(block.id), call)
    }
    const call = byId.get(String(block.tool_use_id))
    if (block.type === 'tool_result' && call) {
      call.output =
        typeof block.content === 'string'
          ? block.content
          : JSON.stringify(block.content)
    }
  }
  let result
  const replies: string[] = []
  let weeklyUse: number | undefined
  for (const line of text.split('\n')) {
    const event = parseLine(line)
    if (event?.type === 'result') {
      result = event
      // A session replies again when a background task ends. The owner sees every reply.
      replies.push(event.result ?? '')
    }
    weeklyUse = weeklyUseOf(event) ?? weeklyUse
    const content = event?.message?.content
    for (const block of Array.isArray(content) ? content : []) {
      addBlock(block)
    }
  }
  return {
    calls,
    final: replies.join('\n\n'),
    finished: result?.is_error === false,
    seconds: Math.round((result?.duration_ms ?? 0) / 1000),
    outputTokens: result?.usage?.output_tokens ?? 0,
    weeklyUse,
  }
}

/** Errors that come from the user's interactive zsh setup and cost the agent a command's output. */
const SHELL_ERRORS = [
  /no matches found: /u,
  /defining function based on alias/u,
  /Usage: eza |possible values: modified, changed, accessed/u,
]

export const shellErrors = ({ calls }: Transcript) =>
  calls
    .filter(({ name }) => name === 'Bash')
    .flatMap(({ input, output }) =>
      SHELL_ERRORS.filter(
        (error) => error.test(output) && !error.test(String(input.command))
      ).map(() => String(input.command).slice(0, 160))
    )
