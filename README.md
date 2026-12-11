# Task River

Preview how remaining OmniFocus actions fit around existing Fastmail events today and tomorrow. This local prototype reads both sources through Executor on the Mac. It does not write events, modify tasks, or install a timer.

## Run

Use Bun 1.4.5 or later and run `bun install`. It points Git at the pre-commit hook in `.githooks/`, which runs Oxlint and Oxfmt on staged files, and replaces the installed tsrs with the Effect-patched build from `@effect/tsgo`.

- `bun run lint` and `bun run lint:fix` run Oxlint.
- `bun run fmt` formats with Oxfmt, and `bun run fmt:check` reports unformatted files.
- `bun run typecheck` runs strict tsrs over `src/`, including Effect language service diagnostics.
- `bun run test` runs the offline scheduling and reconciliation scenarios.
- `bun run preview` reads the live sources with an `EXECUTOR_TOKEN` supplied by your local secret provider. Executor must be listening on `127.0.0.1:4789`. Output may include private task names; do not commit it.

## Scheduling rules

Daily windows are 06:00–23:00 America/New_York. `Slot/Evening` tasks must fit entirely within 18:00–23:00. Unestimated actions get five minutes. Existing events, effective defer dates, and predecessor completion times constrain placement. The margin report compares the five-minute plan with a ten-minute fallback and reports free time, new deadline misses, and tasks spilling into another day.

## Before writes

The live preview assumes no prior scheduler writes. `src/ledger.ts` stores a unique marker in SQLite before a create. Only the first claim may send. After an interruption, a new process can bind the original event ID only when a complete lookup finds exactly one matching marker on Task River. No match is not permission to retry. `bun run test` exercises a hard process exit with a calendar fixture. The same recovery path has also been exercised against one disposable Fastmail event.

The ledger is not yet wired into a scheduled writer. Before a real-task pilot, connect it to inventory reads across runs, handle completion and recurring occurrences, and verify locking, backoff, and narrowly scoped approvals.
