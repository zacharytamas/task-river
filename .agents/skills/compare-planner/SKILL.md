---
name: compare-planner
description: Compare the planner and pressure assessment with an older commit on thousands of awkward generated weeks. Use after any change to src/domain, before you commit a refactor, a speedup or a new planning rule, or when a review says a planner change missed a case.
---

# Compare the planner with an older commit

```sh
bun .agents/skills/compare-planner/compare.ts origin/main
```

It runs `plan` and `assess` from the working tree and from the given commit on the same 8,000 weeks. Most weeks are short of time with deadlines minutes apart, and each adds a few of these: missing and unreadable estimates, action groups, holds, cycles, several prerequisites, saved blocks, defer times, events, and schedules. It prints how many weeks changed, which states those weeks share, and the smallest week that still changes.

- **Results must stay the same** (a refactor or speedup): it must report 0 changed weeks. Do not explain a difference away. Fix it, or tell the owner about it.
- **Results should change**: check that the smallest week changed in the way you meant, and that no state you did not think of appears in the list. Add a test for the smallest week.

It compares only what `plan` and `assess` return. It does not cover reading, saving, completing tasks or the page.
