# Task River

Preview how remaining OmniFocus actions fit around existing Fastmail events today and tomorrow. This local prototype reads both sources through Executor on the Mac. It does not write events, modify tasks, or install a timer.

## Run

Use Node 22.22 or later. No package installation is required.

- `npm test` runs the offline scheduling and reconciliation scenarios.
- `npm run preview` reads the live sources with an `EXECUTOR_TOKEN` supplied by your local secret provider. Executor must be listening on `127.0.0.1:4789`. Output may include private task names; do not commit it.

## Scheduling rules

Daily windows are 06:00–23:00 America/New_York. `Slot/Evening` tasks must fit entirely within 18:00–23:00. Unestimated actions get five minutes. Existing events, effective defer dates, and predecessor completion times constrain placement. The margin report compares the five-minute plan with a ten-minute fallback and reports free time, new deadline misses, and tasks spilling into another day.

## Before writes

The live runner assumes no prior scheduler writes. Recovery and the five-write limit currently run in simulation. Next, persist each create intent in SQLite before issuing it and recover the event ID after a real process exit. Do not enable unattended writes until ownership, locking, retry handling, and narrowly scoped approvals are verified.
