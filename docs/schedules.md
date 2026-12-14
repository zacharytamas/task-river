# Task schedules

Task River reads daily schedules from [schedules.json](../schedules.json). The [OmniFocus mapping](../omnifocus-schedules.json) connects the Morning, Evening, Domestic, Hygiene, and Bedtime tags under `Slot` to those schedules.

A schedule defines when one task occurrence may run. Hygiene allows either 06:00 to 07:00 or 21:00 to 23:00. A task assigned only to Hygiene can move between those ranges. To brush twice, create two tasks. Assign Hygiene and Morning to one, and Hygiene and Bedtime to the other. The task provider owns recurrence.

## How schedules combine

Task River owns each schedule's stable ID, display name, default ranges, and optional overrides by day of the week. Each task references zero or more schedule IDs. Changing a name or time range preserves the assignments.

**Match any range within a schedule and every schedule on the task.** Start with the planning day, currently 06:00 to 23:00 in America/New_York. Each assigned schedule narrows that day to the times it allows. Adding a schedule can never expand availability.

| Task | Assigned schedules | Allowed local times |
| --- | --- | --- |
| Read | None | 06:00 to 23:00 |
| Take vitamins | Morning | 06:00 to 12:00 |
| Trim nails | Hygiene | 06:00 to 07:00 or 21:00 to 23:00 |
| Brush teeth in the morning | Hygiene and Morning | 06:00 to 07:00 |
| Brush teeth before bed | Hygiene and Bedtime | 21:00 to 23:00 |
| Read before bed | Evening and Bedtime | 21:00 to 23:00 |
| Read with conflicting assignments | Morning and Bedtime | No overlap |

Treat each range as start-inclusive and end-exclusive. Merge overlapping or adjacent ranges within a schedule before intersecting schedules. Assignment order and duplicates have no effect. A block must fit in one continuous opening. It can finish exactly at the end. Never split a task across a gap or relax a restriction when a deadline passes.

## Configuration

Each key in [schedules.json](../schedules.json) is a schedule ID. Use a display name and at least one pair of zero-padded 24-hour local times. Each end must be later than its start on the same day. Times outside the planning day do not extend it.

```json
{
  "hygiene": {
    "name": "Hygiene",
    "ranges": [
      ["06:00", "07:00"],
      ["21:00", "23:00"]
    ]
  }
}
```

Task River rejects unknown schedule fields and weekday names when it loads the configuration.

Use `rangesByDay` to replace the default `ranges` on specific days. Use full lowercase day names from `monday` through `sunday`. An omitted day uses the defaults. An empty list such as `"sunday": []` closes that day.

Domestic skips work hours on weekdays. On Saturday and Sunday, it allows tasks throughout the day from 06:00 to 23:00.

```json
{
  "domestic": {
    "name": "Domestic",
    "ranges": [
      ["06:00", "09:00"],
      ["17:00", "23:00"]
    ],
    "rangesByDay": {
      "saturday": [["06:00", "23:00"]],
      "sunday": [["06:00", "23:00"]]
    }
  }
}
```

Each key in [omnifocus-schedules.json](../omnifocus-schedules.json) is an OmniFocus tag ID. Its value is the corresponding schedule ID. Add the IDs of your actual tags alongside the existing entries. A task inherits every mapping on the path from its tag to the root. Use independent tags for Hygiene, Morning, and Bedtime so you can combine them freely.

The preview reads the configuration on launch. Restart the development server after editing. For production, run `bun run build` again and restart the server.

## Who owns the data

| Owner | Responsibility |
| --- | --- |
| Task River | Define schedules in configuration and resolve their IDs to allowed times. Evening uses the same rules as every other schedule. |
| Task provider | Persist tasks and supply schedule IDs for each occurrence through the [task snapshot](../src/domain/task.ts). A native store can persist the IDs directly. |
| [OmniFocus adapter](../src/services/omnifocus.ts) | Map configured tag IDs to schedule IDs. Resolve descendant tags here. Preserve the existing mapping from `Slot/Evening` to `evening`. |

Adding a schedule requires a definition and, for OmniFocus, a separate tag mapping. Only the adapter knows the tag hierarchy. Replacing the provider must leave definitions, planning, and reports unchanged. Given equivalent tasks, schedule IDs, and calendar inputs, both providers must produce the same placements and explanations.

An unrelated tag adds no restriction. An unknown schedule ID or an unreadable configured mapping is an error. Treating missing data as an empty assignment would allow restricted work at the wrong time.

## Placement and reporting

Keep deadline priority. When deadlines tie, give the more constrained task first choice. At 06:55, morning brushing and trimming nails each need five minutes. Brushing gets the last morning opening because trimming nails can still happen at 21:00. The planner compares the total minutes allowed by each combination over the planning week, before calendar events, task lengths, or existing bookings. Fewer minutes win. This rule orders candidates. It does not displace a valid reservation on an ordinary refresh.

Task River checks the provider’s schedule IDs against the configured catalog before planning. It resolves each combination once for the week and uses the same windows for placement, deadline recovery, capacity, and the longer-estimate scenario. Tasks with conflicting schedules skip deadline recovery so they cannot use up repair attempts for other tasks. If a schedule changes, release a future reservation that no longer fits. Keep an active block in place and report the conflict.

- **Conflicting schedules** means the assigned schedules have no time in common on any day of the planning week. Name the schedules so the user can correct the assignment.
- **No slot** means the schedules allow some time, but no uninterrupted opening fits within the planning horizon. A full calendar or a long task can cause this.
- **Capacity** reports the planning day and each distinct combination of schedules in the backlog. It counts overlapping minutes once within each reported window. Two separate gaps contribute to total free time. Only the longest continuous gap determines the largest opening.

The web agenda lists every scheduling problem, including active blocks outside their allowed hours, even when a missed deadline takes the headline. After completion, the list clears until a fresh plan arrives.

## Acceptance contract

Each case in [schedule-cases.json](schedule-cases.json) starts on an ordinary New York day with no events, reservations, dependencies, defer dates, or deadlines. Tasks appear in provider order. All times are local. A bare time means today. Each task must appear exactly once in `starts`, `conflicts`, or `noSlot`. Omitted result groups are empty.

Run `bun run test src/domain/schedule.test.ts src/services/providers.test.ts` to check the planner and the provider contract. The acceptance cases use fixture schedules. The Domestic regression test uses the app configuration.
