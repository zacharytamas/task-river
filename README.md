# Task River

Task River shows how your remaining OmniFocus work fits around Fastmail events. It reads both through Executor on this Mac and saves the plan locally. The web page lets you complete a task in OmniFocus. The terminal preview and all Fastmail access are read-only.

## Run

Use Bun 1.4.5 or later and run `bun install`. It points Git at the pre-commit hook in `.githooks/`, which runs `ultracite fix` on staged files, and patches tsrs with the Effect language service from `@effect/tsgo`.

`bun run preview` prints the plan for today and tomorrow and its signal: ROOM, TIGHT, or SLIPPING. It needs `EXECUTOR_TOKEN` from your local secret provider and Executor listening on `127.0.0.1:4789`. Set `EXECUTOR_URL` to use another loopback address. The output names your tasks; do not commit it.

`bun run dev` serves the week page at `http://127.0.0.1:5173` with Vite. `bun run build` then `bun run start` serves the built page at `http://127.0.0.1:4790` (set `PORT` to change it). Both listen only on this Mac; reach them from a phone with `tailscale serve`. The server needs the same `EXECUTOR_TOKEN`. It answers with the last saved plan at once; when that plan is more than 30 seconds old it reads OmniFocus and Fastmail again in the background, and the page picks up the new plan a few seconds later. Only the first read, with nothing saved, waits.

The page keeps the previous plan visible while checking for changes. If a refresh fails, the error appears alongside the plan. When session storage is available, the tab saves the last successful agenda, including task and event names. On reload it can show a copy up to a day old while it requests the latest plan.

Tap the circle on a task row to mark it done in OmniFocus. Anyone who can reach this server can complete tasks, so keep access private.

One-tap completion for repeating tasks and steps in repeating routines requires a Swiss build that provides `completionToken` in `omnifocus_schedule_snapshot` and the `omnifocus_complete_scheduled_task` command. Refresh the agenda after updating Swiss and restarting Executor. Task River keeps the token on the server. Unrelated agenda refreshes leave the button valid while the task and token stay the same.

The tap approves that one guarded command. If Executor pauses for approval, Task River resumes the same execution once, only for a matching tool, task ID and completion token with no extra input. It never saves permission or retries the command. Other prompts stay paused and the page reports the approval requirement.

Swiss compares the action and its ancestors with the saved state immediately before completion. Changes on another device must reach this Mac before Swiss can detect them. Identical restored states can look the same. If a task changes or a response is lost, Task River requests a fresh plan and never retries the write automatically. Check OmniFocus before repeating an unconfirmed action.

An external-link icon opens the current task in OmniFocus when the plan lacks usable evidence, including an active block whose token changed. Check the occurrence before completing it there. Older Swiss versions support the original ID check for ordinary tasks and cannot check repeating ancestors.

After confirmation, the page releases the block and hides the old pressure assessment while the server refreshes in the background. A failed refresh retries only the read. The server allows 30 seconds for each refresh or completion request.

Task River stores names and completion evidence in a separate `state/plan-v2-*` file for each provider and store. Set `TASK_RIVER_STORE` to a distinct, stable name before switching OmniFocus databases. Use the same name for the CLI and server. Swiss does not report a database ID. The default `local` store can read reservations from the old `state/plan` file. It leaves that file intact for rollback and never trusts it for completion.

An active block retains its original completion evidence. A provider that can identify a different occurrence releases the old reservation. Restarting the server invalidates old completion buttons until the page refreshes.

## Task providers

Choose the layers in `src/services/live.ts`. The preview uses only `TaskSource`. The server pairs that same source with `TaskCompletion`. The in-memory provider in `src/services/memory.ts` runs without Executor. Run `bun run test src/services/providers.test.ts` to exercise both providers with a synthetic calendar.

- `bun run test` runs the Vitest suite.
- `bun run test:browser` builds the app and checks the task menu in Chromium and WebKit with a synthetic agenda. Install the browsers once with `bunx playwright install chromium webkit`.
- `bun run bench` runs the planner and pressure assessment offline on six synthetic backlogs. It reports median and 95th percentile times over 25 runs after one warmup, plus deadline misses and the signal. It excludes network and storage time. Use `generatedWeek(seed, size)` in `src/domain/scenarios.ts` to replay a generated case.
- `bun run typecheck` runs strict tsrs over `src/`, including Effect diagnostics.
- `bun run check` and `bun run fix` run Ultracite (Oxlint and Oxfmt).

## How it plans

- Blocks go between 06:00 and 23:00 America/New_York. Tasks must fit within every assigned [schedule](docs/schedules.md). Each schedule can allow several ranges and change them by day of the week. The OmniFocus mapping covers Morning, Evening, Domestic, Hygiene, and Bedtime under `Slot`.
- A task with no estimate gets five minutes.
- Blocks avoid timed events on every calendar. All-day events never block time.
- Blocks respect defer times and planned predecessor finishes. New blocks normally start on a five-minute mark.
- Work is placed in deadline order, and prerequisites inherit the deadlines of the work they unlock. Overdue work goes first. For equal deadlines, work with fewer allowed minutes takes priority.
- When you finish the current task early, the next refresh replans future work from the time the task and calendar reads finish. The most urgent task that fits can start immediately, even between five-minute marks. When deadlines and allowed minutes are equal, the previous agenda order breaks ties before source order, including unfinished tasks whose blocks have passed.
- Ordinary refreshes keep eligible bookings for today and tomorrow and plan the remaining five days fresh each time. An open task already in progress stays put.
- If the first plan misses an upcoming deadline, the planner tries up to 12 alternative schedules. It can release future bookings or move a task and its prerequisites earlier in the queue. Active blocks stay fixed and overdue work keeps priority. It prefers fewer missed deadlines, then fewer deadlines without a known finish, less total lateness, and finally fewer moved bookings. A tie preserves the original plan. SLIPPING describes the selected schedule. The search cannot prove that every alternative would miss a deadline.

The signal is SLIPPING when the plan misses an upcoming deadline. It is TIGHT when a window with work in it has under 30 usable minutes left, when a task finds no opening, or when giving unestimated tasks ten minutes would miss a deadline or push scheduled work to another day. Otherwise it is ROOM. Work already past due is listed apart and does not change the signal.

## Layout

- `src/domain/`: pure planning. Schemas for OmniFocus and Fastmail data, the planner, and the pressure assessment.
- `src/services/`: Effect services for Executor, OmniFocus, and the calendar.
- `src/read-plan.ts` reads both sources and plans, and `src/replan.ts` plans against the saved plan and saves the new one. `src/report.ts` renders it as text, and `src/agenda.ts` as the JSON the page reads.
- `src/server/api.ts` serves that JSON, and `src/server/latest.ts` keeps the newest plan and refreshes it. `src/ui/` is the `effect/ui` page, built by Vite (`vite.config.ts`, `index.html`), and `serve.ts` runs the build.
- `src/main.ts` is the CLI.
