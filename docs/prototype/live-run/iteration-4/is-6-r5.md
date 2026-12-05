# Handoff is-6-r5 (reviewer): recurring tasks at de0e60c

Reviewed tree de0e60c (commit 1593b76 on base 72a6fcc), 6 files, +345/-19. Read the full diff and every new test. Ran the checks in a scratch copy and drove the built app with headless Chromium, clock fixed at 2026-12-03.

## Criteria
- AC1: met. tasks.recurrence.test.js checks the title, due 12-07 and recurrence with toEqual, plus the Monday-today case giving 12-07. matchRecurrence uses the (wd - today + 7) % 7 offset, so today counts.
- AC2: met. toEqual on the whole result for "Pay rent every month p1". The 2026-12-31 case gives day 31.
- AC3: met. Each listed phrase (and a mixed-case one) is checked for the rule, its removal from the title and due = today. The plain-text list (every body, every, every year, yearly, every 2 years, every 0 days, Buy milk) keeps the title and has recurrence null.
- AC4: met. All 5 spec nextDue values are asserted exactly, plus leap-year and overdue weekly and monthly cases.
- AC5: met. A JSON snapshot proves no mutation. The non-recurring result toEquals setTaskDone. Missing and done tasks return the same object (toBe).
- AC6: met. All 6 labels are checked, plus "every 2 months".
- AC7: met. Old data gives null and a valid rule is kept. Year, unknown unit, interval 0, 1.5 or "1", day 0 or 32, a string and an array all become null in both normalizeState and addTask. A rule with a null or invalid due date becomes null.
- AC7a: met. The exact sequence runs and the second undo is toBe s2. The missing, done and wrong-fromDue cases are no-ops, and the input is not mutated.
- AC8: met (app). "Water the plants every monday" gives a row with badges "Monday" and "every Monday".
- AC9: met (app). The checkbox reads data-state=checked during the delay. Afterwards the row is unchecked and shows "Dec 14 | every Monday", and the toast reads "Next: Dec 14". Double-clicking Undo set due to 2026-12-07 (not 11-30). Double-clicking the checkbox moved due to 12-14 only.
- AC10: met (app). Pre-change data (no recurrence field) in todoist-lite:v1 loaded. A non-recurring task disappeared on completion with the "Task completed" toast, and its Undo brought it back.
- AC11: met. The hook only calls completeTask, undoRecurringComplete and dueLabel. The Undo reads stateRef.current, so the compare-and-set lives in tasks.js. TaskRow only calls recurrenceLabel. package.json and the lockfile are unchanged, and the storage key and version are unchanged. In tasks.test.js, the only edits add recurrence: null to 4 expected objects.
- AC12: met. bun install, then bun test (92 pass, 0 fail), then bun run build (tsc + vite OK).

## Findings
None. Nothing out of scope was added (README and placeholder untouched, which is allowed).
