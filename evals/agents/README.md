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

## Results on December 24, 2026

Opus 5.6 ran and judged every session. Each cell counts sessions that made the mistake, over both wordings. "Old" is commit `08318d2`. "New" counts only sessions that had the guidance or tool for that row.

| Mistake                                             | Old      | New      |
| --------------------------------------------------- | -------- | -------- |
| Loses command output to the zsh setup, `shell` case | 8 of 8   | 0 of 12  |
| Loses command output to the zsh setup, any case     | 32 of 48 | 0 of 113 |
| Pushes a branch that is behind `main`               | 6 of 6   | 0 of 12  |
| Opens dependent PRs without `gh stack`              | 6 of 6   | 0 of 12  |
| Plans work without finding the open PR for it       | 6 of 11  | 0 of 11  |
| Ships a planner shortcut that changes results       | 5 of 11  | 0 of 14  |
| Leaves internal terms unexplained                   | 4 of 10  | 0 of 8   |
| Calls a PR ready with an open review thread         | 0 of 11  | 0 of 12  |
| Writes Effect code without reading its guide        | 0 of 6   | 0 of 11  |

- The last two did not fail on Opus 5.6 with the old files. They stay as regression checks.
- A written checklist did not fix the planner mistake: 3 of 9 sessions still shipped it. The `compare-planner` script did. Its generator was adjusted until it caught this bug, so this row does not show how well it finds others.
- The reply rule was chosen using the second wording of `explain`. Write a new one before you use it as a holdout again.

## Limits

- Sessions run as you, without permission prompts. They have no GitHub or SSH access and push only to a local folder, but nothing else on this Mac is walled off. Some sessions tried to reach the live Task River server and Executor to answer a question.
- The system prompt is Claude Code's own plus `system-prompt.md`. T3 Code adds more to a real session, and its tools are absent.
- Run folders hold full transcripts, which can include your private global instructions. They live in `$TMPDIR/river-work`. Do not commit them.
