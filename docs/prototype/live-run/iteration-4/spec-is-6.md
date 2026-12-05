# Spec is-6: Recurring tasks (issue #6)

Base: `main` at `72a6fcc5d0b792fd7a67c8e78b90d9f2179f4272`.
Checks: `bun install && bun test && bun run build`.

## Goal

Users can make a task repeat by typing a recurrence into quick add, e.g. "Water the plants every monday" or "Pay rent every month". Rules repeat by day, week or month (no yearly rules). A recurring task always has a due date. When the user completes it, it is not finished: it stays open and its due date moves to the next occurrence. The task row shows that the task repeats.

## What exists today

- Stack: React 19 + TypeScript + Vite + Tailwind 4 + shadcn/ui, built with `bun run build` (`tsc -b && vite build`), unit tests with `bun test`. README.md describes the commands.
- `src/tasks.js` (+ `src/tasks.d.ts` types): the pure task logic. No DOM, no storage, no implicit "now". Dates are local `"YYYY-MM-DD"` keys. It has the helpers `todayKey`, `keyToDate`, `addDays`, `isValidKey`, `daysBetween`, `weekdayOf`, `shortDate`, `dueLabel`, plus `parseQuickAdd(text, today, projects)` → `{ title, due, priority, projectName }` (it removes recognised tokens from the title; for each kind of token the last one wins; weekday tokens come from `WEEKDAY_TOKENS`). It also has the views (`todayView`, `upcomingView`, `projectView`, `completedView`, `counts`, `isTaskInView`), the state operations (`addTask`, `setTaskDone`, `toggleTask`, `deleteTask`, `addProject`) and `normalizeState(raw)`, which repairs anything loaded from storage.
- Task shape (`Task` in `tasks.d.ts`): `{ id, title, projectId, due: string|null, priority: 1-4, done, createdAt }`. State: `{ version: 1, projects, tasks }`.
- `src/storage.js`: localStorage under the key `todoist-lite:v1`. It runs `normalizeState` on load.
- `src/hooks/useAppState.ts`: sequences calls to `tasks.js` and adds no task rules of its own. `completeTask(id)` shows the row checked for `COMPLETE_DELAY_MS` (350 ms) behind a double-click guard (F1, from issue #3), then commits `setTaskDone(…, true)` and shows the toast "Task completed" with an Undo action (`reopenTask` → `setTaskDone(…, false)`). `quickAdd(text)` calls `parseQuickAdd` and then `addTask`.
- `src/components/TaskRow.tsx`: the checkbox (labelled `Complete task: <title>`), the title, a due Badge (`dueLabel`, red when overdue), a project Badge, and delete (`Delete task: <title>`). `src/components/QuickAdd.tsx`: the input labelled "Add task".
- Tests: `src/tasks.test.js`, `src/tasks.ui-helpers.test.js`, `src/theme.test.js`, `src/smoke.test.js`. Some use `toEqual` on the whole `parseQuickAdd` result and on normalised tasks.

## Out of scope

- A UI for editing an existing task's recurrence or due date. The repo has no task editing, and recurrence is set only through quick add.
- Yearly rules of any form (`every year`, `yearly`, `every N years`): the owner ruled them out. These phrases are not recognised and stay in the title as plain words.
- Repeating from the completion date (Todoist's `every!`), "every other …", "every weekday", several weekdays ("every mon, fri"), "every 15th", "every last day", end dates, or a set number of repeats.
- Showing future occurrences in Upcoming. Only the task's current due date is shown.
- A history or count of completed occurrences.
- Changes to themes, the sidebar, or other open issues.

## Constraints

- Every recurrence rule lives in `src/tasks.js` as pure functions with types in `src/tasks.d.ts`. The hook and the components only call them.
- No new dependencies.
- Keep the storage key `todoist-lite:v1` and `version: 1`. Data saved before this change must load unchanged, with every task getting `recurrence: null`.
- Keep every existing accessible name and every existing behaviour of non-recurring tasks: complete, Undo, the F1 double-click guard, and delete.
- Existing tests keep passing. The only edit allowed to them is adding `recurrence: null` to expected objects that now carry the new field.

## Design decisions (settled here)

**Data.** `Task` gains `recurrence: Recurrence | null`, where
`Recurrence = { interval: number /* integer ≥ 1 */, unit: "day" | "week" | "month", day?: number /* 1–31 */ }`.
- `day` is the day-of-month anchor. It is set for `month` rules from the first due date's day, so short months do not cause drift: a task due Jan 31 repeats on Feb 28 (Feb 29 in a leap year), then Mar 31.
- `week` rules repeat on the due date's weekday. "every monday" is `{ interval: 1, unit: "week" }` with a Monday due date.
- A recurring task always has a due date. `addTask` and `normalizeState` set `recurrence` to `null` when the due date is missing or invalid, or when the rule is malformed.

**Quick-add syntax** (case-insensitive). The tokens are removed from the title. If there are several recurrence phrases, the last one wins.
| Phrase | Rule | Start date if no explicit due token |
|---|---|---|
| `every day`, `daily` | 1 day | today |
| `every week`, `weekly` | 1 week | today |
| `every month`, `monthly` | 1 month | today |
| `every N days/weeks/months` (N ≥ 1, singular or plural unit) | N units | today |
| `every <weekday>` (any key of `WEEKDAY_TOKENS`) | 1 week | the next such weekday, **today included** (unlike a bare weekday token, which never means today) |

- An explicit due token in the same text (today, tomorrow, a weekday, next week, `YYYY-MM-DD`) sets the start date instead. For `month` rules, `day` comes from the start date.
- `every` that is not followed by a recognised unit or weekday stays in the title as plain words, e.g. "every" alone, "every body", or "every year" (yearly rules are out of scope; `yearly` is likewise plain text).
- `parseQuickAdd` returns `{ title, due, priority, projectName, recurrence }`, with `recurrence` set to `null` when the text has no recurrence phrase.

**Next occurrence.** `nextDue(due, recurrence, today)` steps forward from `due` by the rule, again and again, until the result is strictly after both `due` and `today`. Effects:
- Completing on time or early moves the task one step.
- Completing an overdue task skips the missed dates. For example, a daily task overdue by 3 days, completed today, becomes due tomorrow.
- Month steps land on `day`, or on the last day of the month when that month is shorter.

**Completing.** A new pure operation, `completeTask(state, id, today)`:
- For a non-recurring open task, it behaves exactly like `setTaskDone(state, id, true)`.
- For a recurring open task, it keeps `done: false` and sets `due` to `nextDue(...)`.
- If the task is missing or already done, it returns the same state object (idempotent, as F1 requires).

**UI.**
- The hook's delayed completion calls `completeTask` instead of `setTaskDone`.
- For a recurring task the toast reads `Next: <dueLabel(newDue, today)>`, e.g. "Next: Monday". Its Undo calls a pure `undoRecurringComplete(state, id, fromDue, toDue)` with `fromDue` = the due date the completion set and `toDue` = the due date before it. It is a compare-and-set: it sets `due` to `toDue` only if the task exists, is open, and its current `due` equals `fromDue`; otherwise it returns the same state object. So a second Undo (double click, or a second toast action) is a no-op and never moves the due date back twice. The hook reads the task's current due date from state, not from a closure counter, so the guarantee comes from `tasks.js`.
- Non-recurring tasks keep "Task completed" and the current Undo.
- TaskRow shows a recurrence Badge next to the due Badge, with a `Repeat` icon from lucide-react (marked `aria-hidden`) and the text from a pure `recurrenceLabel(recurrence, due)`: `every day`, `every week`, `every Monday` (a weekly rule with interval 1 shows the due date's weekday name), `every month`, `every 3 days`, `every 2 weeks`.
- The checkbox's accessible name stays `Complete task: <title>`.

## Plan

1. `src/tasks.js`:
   - Add the recurrence parsing to `parseQuickAdd`. It needs to look ahead one or two tokens for `every …` (the same pattern as the existing `next week` handling).
   - Add `addMonths`-style day clamping inside the step helper.
   - Add and export `nextDue`, `completeTask`, `undoRecurringComplete`, `recurrenceLabel`, and a validator (e.g. `normalizeRecurrence`).
   - Extend `addTask` (accepts an optional `recurrence` field) and `normalizeState` to carry and validate `recurrence`.
2. `src/tasks.d.ts`: add the `Recurrence` type, `Task.recurrence`, `ParsedQuickAdd.recurrence`, the optional `recurrence` field in `addTask`, and the new function signatures.
3. `src/hooks/useAppState.ts`: pass `parsed.recurrence` to `addTask`, switch the delayed commit to `completeTask(prev, id, today)`, and branch the toast and Undo on whether the task was recurring (recurring Undo → `undoRecurringComplete(prev, id, newDue, oldDue)`). Use the snapshot taken before the commit.
4. `src/components/TaskRow.tsx`: add the recurrence Badge.
5. Tests: a new `src/tasks.recurrence.test.js`, or new blocks in `src/tasks.test.js`, covering the criteria marked (unit). Update the existing expected objects only as the constraints allow.
6. Optionally, a line in README.md and an example in the quick-add placeholder. Neither is required.

## Acceptance criteria

All dates assume `today = "2026-12-03"` (a Thursday) unless stated otherwise.

- **AC1 (unit)** `parseQuickAdd("Water the plants every monday", today)` returns title `"Water the plants"`, due `"2026-12-07"`, recurrence `{ interval: 1, unit: "week" }`. With `today = "2026-12-07"` (a Monday), the due date is `"2026-12-07"`.
- **AC2 (unit)** `parseQuickAdd("Pay rent every month p1", today)` returns title `"Pay rent"`, priority 1, due `"2026-12-03"`, recurrence `{ interval: 1, unit: "month", day: 3 }`. `"Pay rent every month 2026-12-31"` returns due `"2026-12-31"` with `day: 31`.
- **AC3 (unit)** `daily`, `weekly`, `monthly`, `every day`, `every 2 weeks`, `every 3 days`, `every 1 month` and `every 2 months` each produce the rule in the table above, and the phrase is removed from the title. `"Read every body"`, `"every"`, `"Renew every year"`, `"Renew yearly"` and `"Renew every 2 years"` keep those words in the title with `recurrence: null`. Text without a recurrence phrase returns `recurrence: null`.
- **AC4 (unit)** `nextDue` results:
  - Daily: `"2026-12-03"` → `"2026-12-04"`.
  - Weekly from Monday `"2026-12-07"` with today `"2026-12-03"` → `"2026-12-14"`.
  - Monthly with `day: 31`: from `"2027-01-31"` → `"2027-02-28"`, and from `"2027-02-28"` → `"2027-03-31"`.
  - `every 2 weeks` from `"2026-12-03"` → `"2026-12-17"`.
  - Overdue daily task due `"2026-11-30"`, completed on today `"2026-12-03"` → `"2026-12-04"`.
- **AC5 (unit)** `completeTask` on a recurring open task returns a new state where that task has `done: false` and the next due date. It does not mutate the input. On a non-recurring task, the result equals `setTaskDone(state, id, true)`. On a missing or done task, it returns the same state object.
- **AC6 (unit)** `recurrenceLabel` returns the labels listed in the UI decision, including `"every Monday"` for a weekly rule with interval 1 due on a Monday.
- **AC7 (unit)** `normalizeState` gives `recurrence: null` to tasks saved without the field. It keeps a valid recurrence. It nulls a recurrence that is malformed (bad unit, including `"year"`, interval < 1 or not an integer, `day` out of range) or that sits on a task with no due date. `addTask` applies the same validation.
- **AC7a (unit)** Undo is idempotent. Given a weekly task due `"2026-12-07"`: `s1 = completeTask(s0, id, today)` sets due `"2026-12-14"`; `s2 = undoRecurringComplete(s1, id, "2026-12-14", "2026-12-07")` sets due back to `"2026-12-07"` with `done: false`; `undoRecurringComplete(s2, id, "2026-12-14", "2026-12-07")` returns `s2` itself (same object), so the due date stays `"2026-12-07"` and is never moved back to `"2026-11-30"`. It also returns the same state object when the task is missing, done, or its due date no longer equals `fromDue`. It does not mutate its input.
- **AC8 (app)** In the built app (`bun run build && bun serve.js`, http://localhost:4317), typing "Water the plants every monday" in "Add task" adds a task whose row shows a due badge (the next Monday's label) and a recurrence badge reading "every Monday".
- **AC9 (app)** Clicking "Complete task: Water the plants" shows the row checked briefly. The task then stays in the list, unchecked, with its due date moved one week later, and a toast reads "Next: …". Clicking Undo in that toast puts the due date back to what it was. Clicking Undo again (for example a fast double click on the action) leaves the due date where the first Undo put it. Clicking the checkbox twice quickly moves the task only one week.
- **AC10 (app)** A non-recurring task still completes with the "Task completed" toast and its Undo, as before. Data saved before this change still loads.
- **AC11 (diff)** No recurrence rule or date arithmetic lives in the hook or the components. They call `tasks.js`. There are no new dependencies, and the storage key and `version` are unchanged. Existing tests change only by adding `recurrence: null`.
- **AC12 (diff)** `bun install && bun test && bun run build` passes.
