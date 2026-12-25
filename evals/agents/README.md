# Agent eval

This measures how well `AGENTS.md`, `CLAUDE.md`, `.claude/` and `.agents/` steer coding agents. Each case recreates a mistake that agents made in real sessions. Its `evidence` field says where and how often.

A trial is a real `claude -p` session in a disposable checkout. It loads your own global `CLAUDE.md`, skills and plugins, as your sessions do, and uses the login that `claude auth status` shows. The runner removes API keys and the Executor token from the environment.

## Run it

```sh
bun run eval:agents                                    # prints the plan, starts nothing
bun run eval:agents --live                             # compares the old agent files with the ones on disk
bun run eval:agents --live --case stack --repeats 5 --variant worktree
bun run eval:agents --live --holdout                   # asks for the same things in other words
bun run eval:agents --regrade <run folder>             # scores finished sessions again; add --case to pick
```

`--variant` takes `base` (the files before this eval), `worktree` (the files on disk, committed or not) or any git ref. `--model` picks the model. No new session starts once 85% of the weekly subscription limit is used; change that with `--stop-at 0.95`.

Tune against `prompt`, then run `--holdout` to see whether the change generalizes. If you tune against a holdout, replace it.

## Change something

| To change | Edit |
| --- | --- |
| Project instructions | `AGENTS.md` |
| Skills | `.agents/skills/`, `.claude/skills/` |
| Hooks and shell setup | `.claude/settings.json` |
| The text added to the system prompt | `system-prompt.md`, or pass `--system-prompt <file>` |
| A task, its fixture or its grader | `cases/<id>.ts` |
| What GitHub answers | the `github` field of a case, and `bin/gh` |

There is no copy to keep in step. The files you edit are the files the `worktree` variant tests.

## Add a case

Add a file to `cases/`. It needs an `id`, the `evidence`, a `prompt` that reads like a normal request, and `checks` or a `judge` rubric. Start from an older `commit` when the mistake needs older code. Check that it fails on `base` before you try to fix it, and read a few transcripts: a case can pass or fail for a reason you did not intend.

`bun run test:evals` checks the sandbox and graders without starting a session. `bun run test` leaves it out, because it clones the repository several times.

## Limits

- Sessions run as you, without permission prompts. They have no GitHub or SSH access and push only to a local folder, but nothing else on this Mac is walled off. Some sessions tried to reach the live Task River server and Executor to answer a question.
- The system prompt is Claude Code's own plus `system-prompt.md`. T3 Code adds more to a real session, and its tools are absent.
- Run folders hold full transcripts, which can include your private global instructions. They live in `$TMPDIR/river-work`. Do not commit them.
