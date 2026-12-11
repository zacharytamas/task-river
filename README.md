# Task River

Task River shows how your remaining OmniFocus work fits around Fastmail events. It reads both through Executor on this Mac and saves the plan locally. It never edits tasks or calendar events.

## Run

Use Bun 1.4.5 or later and run `bun install`. It points Git at the pre-commit hook in `.githooks/`, which runs `ultracite fix` on staged files, and patches tsrs with the Effect language service from `@effect/tsgo`.

`bun run preview` prints the plan for today and tomorrow and its signal: ROOM, TIGHT, or SLIPPING. It needs `EXECUTOR_TOKEN` from your local secret provider and Executor listening on `127.0.0.1:4789`. Set `EXECUTOR_URL` to use another loopback address. The output names your tasks; do not commit it.

Each plan is saved to `state/plan`, which Git ignores and which holds your task names. The next plan keeps that plan's blocks for today and tomorrow where they are unless a deadline needs them moved. Deleting the file is safe: the next read starts over.

- `bun run test` runs the Vitest suite.
- `bun run typecheck` runs strict tsrs over `src/`, including Effect diagnostics.
- `bun run check` and `bun run fix` run Ultracite (Oxlint and Oxfmt).

## How it plans

- Blocks go between 06:00 and 23:00 America/New_York. Tasks tagged `Slot/Evening` must fit between 18:00 and 23:00.
- A task with no estimate gets five minutes.
- Blocks avoid timed events on every calendar. All-day events never block time.
- A block starts on a five-minute mark, after the task's defer time and after its predecessors' blocks end.
- Work is placed in deadline order, and prerequisites inherit the deadlines of the work they unlock. Overdue work goes first.
- Blocks for today and tomorrow are kept from one plan to the next. The rest of the next seven days is planned fresh each time.

The signal is SLIPPING when the plan misses an upcoming deadline. It is TIGHT when a window with work in it has under 30 usable minutes left, when a task finds no opening, or when giving unestimated tasks ten minutes would miss a deadline or push scheduled work to another day. Otherwise it is ROOM. Work already past due is listed apart and does not change the signal.

## Layout

- `src/domain/`: pure planning. Schemas for OmniFocus and Fastmail data, the planner, and the pressure assessment.
- `src/services/`: Effect services for Executor, OmniFocus, and the calendar.
- `src/read-plan.ts` reads both sources and plans, and `src/replan.ts` plans against the saved plan and saves the new one. `src/report.ts` renders it as text, and `src/agenda.ts` as JSON.
- `src/main.ts` is the CLI.
