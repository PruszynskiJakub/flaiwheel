# Handoff is-6-r4 (implementer): recurring tasks

Commit 1593b76 (tree de0e60c) on story/is-6, sole commit on base 72a6fcc. r4: no code changes; re-ran check `tests` at de0e60c (passed) since r3 ended without a tree. No findings. Rest carried over from r3.

## What was built
- `src/tasks.js`:
  - `matchRecurrence` (private) plus changes to `parseQuickAdd`. It recognises `daily/weekly/monthly`, `every day|week|month`, `every N day(s)|week(s)|month(s)` (N ≥ 1) and `every <weekday>` (today counts). The last phrase wins. An explicit due token sets the start date. Returns `recurrence`, or null when the text has no phrase.
  - New exported functions: `normalizeRecurrence(rec, due)` (the validator; a month rule with no `day` gets it from `due`), `nextDue`, `recurrenceLabel`, `completeTask(state,id,today)` and `undoRecurringComplete(state,id,fromDue,toDue)` (compare-and-set).
  - The month step clamps to the last day of shorter months (`addMonthsClamped`).
  - `addTask` and `normalizeState` now carry `recurrence` and validate it.
- `src/tasks.d.ts`: adds `Recurrence`, `Task.recurrence`, `ParsedQuickAdd.recurrence`, an optional `recurrence` field in `addTask`, and the new signatures.
- `src/hooks/useAppState.ts`:
  - The delayed commit calls `completeTask` from tasks.js (imported as `completeTaskState`).
  - If the task before the commit had a recurrence and is still open after it, the toast reads `Next: <dueLabel>`. Its Undo calls `undoRecurringComplete(stateRef.current, id, newDue, oldDue)`.
  - Any other task gets the old "Task completed" toast and Undo.
  - `quickAdd` passes `parsed.recurrence` to `addTask`.
- `src/components/TaskRow.tsx`: a recurrence Badge after the due Badge, with a `Repeat` icon (`aria-hidden`) and the text from `recurrenceLabel`.
- Tests: new file `src/tasks.recurrence.test.js`. In `src/tasks.test.js` the only change is `recurrence: null` added to 4 expected objects.

## How each criterion was verified
- AC1–AC7a (unit): `src/tasks.recurrence.test.js`, exact spec values:
  - AC1 includes the case where today is Monday.
  - AC2 uses `toEqual` on the whole result.
  - AC3 covers every listed phrase and the plain-text cases.
  - AC4 covers every listed `nextDue` case, plus a leap-year case.
  - AC5 covers the no-mutation check, equality with `setTaskDone`, and the same state object coming back.
  - AC6 covers every label.
  - AC7 covers the malformed rules, including `"year"`, a missing due date, old data, and `addTask`.
  - AC7a runs the exact sequence and checks with `toBe` that the second Undo returns the same object, plus the missing, done and wrong-`fromDue` cases.
  - 92 pass, 0 fail.
- AC8–AC10 (app): headless Chromium (Playwright) on the built app served by `bun serve.js`, today = 2026-12-03. A preload put old-format data in localStorage under `todoist-lite:v1`: a task with no `recurrence` field.
  - Old data loaded, and was stored back with `recurrence: null`.
  - Adding "Water the plants every monday" showed the badges `Monday` and `every Monday` (AC8).
  - Completing it: the checkbox was checked during the delay, then unchecked. The badges read `Dec 14` and `every Monday`, and the toast read "Next: Dec 14" (AC9).
  - Double-clicking Undo set the due date back to 2026-12-07, not to 11-30.
  - Double-clicking the checkbox moved the task to 12-14 only.
  - The non-recurring task left the list, showed the "Task completed" toast, and came back after Undo (AC10).
- AC11 / AC12 (diff): the hook and TaskRow only call tasks.js and contain no date arithmetic. No new deps; storage key and `version` unchanged.

## Uncertain
- The Undo double-click in the app may land its second click after Sonner has already closed the toast. Due date stayed correct either way; AC7a unit test proves it in tasks.js.
- Extras not in spec:
  - `every 0 days` stays plain text.
  - `undoRecurringComplete` also returns the same state when `toDue` is not a valid date.
  - `recurrenceLabel(null)` returns "".
- README/placeholder unchanged (optional).
