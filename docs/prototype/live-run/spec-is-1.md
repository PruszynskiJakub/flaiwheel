# Spec: is-1 — Todoist-like task app

Source: issue #1. Repo today: `serve.js` (Bun static server that serves files relative to the repo root, `/` → `index.html`), `package.json` (`bun test`), `src/smoke.test.js`. No dependencies, no build step. Both must stay that way.

## Goal

A small, single-user task manager that runs in the browser from `bun serve.js` (http://localhost:4317). Projects in a sidebar, tasks with due date and priority, Inbox/Today/Upcoming/project views, a quick-add box that parses natural input. Data lives in localStorage. All task logic sits in a pure module with `bun test` tests.

## Out of scope

Dark mode (issue #2 is a separate issue), sync or accounts, recurring tasks, subtasks, labels, editing a task after creation (beyond complete and delete), renaming, deleting or reordering projects, drag and drop, times of day, i18n. Don't change `serve.js` or `package.json` unless something can't work without the change.

## Files

| File | Role |
|---|---|
| `index.html` (repo root) | App shell. Loads `src/styles.css` and `<script type="module" src="src/app.js">`. |
| `src/tasks.js` | **Pure** logic module: no DOM, no `localStorage`, no `Date.now()`/`new Date()` without arguments. "Today" is always passed in. |
| `src/storage.js` | Load and save state to localStorage, plus migration and defaults. Small. |
| `src/app.js` | DOM rendering and event wiring. Imports `tasks.js` and `storage.js`. |
| `src/styles.css` | Styles. |
| `src/tasks.test.js` | `bun test` tests for `tasks.js`. |

`src/smoke.test.js` may stay or go.

## Data model

Dates are local calendar dates as `"YYYY-MM-DD"` strings. Never store timestamps for due dates, and never use `toISOString()` for date keys, because it shifts dates through UTC.

```js
// state
{ version: 1, projects: Project[], tasks: Task[] }
// Project
{ id: string, name: string }            // Inbox: { id: "inbox", name: "Inbox" }
// Task
{ id: string, title: string, projectId: string,
  due: string | null,                   // "YYYY-MM-DD"
  priority: 1 | 2 | 3 | 4,              // 1 = p1 most urgent; default 4
  done: boolean, createdAt: number }    // createdAt = ms epoch, for stable ordering
```

- The Inbox project (`id: "inbox"`) always exists. Loading state that lacks it adds it. It can't be removed (no UI for removal anyway).
- Project names are unique case-insensitively and are trimmed. Adding a duplicate name (or an empty one) is a no-op that returns the existing project, or is rejected.
- IDs: any unique string (for example `crypto.randomUUID()` in the app layer). The pure module takes IDs or an id generator as parameters, so tests stay deterministic.

## Pure module API (`src/tasks.js`)

Exact names are the implementer's choice, but these capabilities must exist, be exported and be tested:

1. **Date helpers.** `todayKey(date: Date) → "YYYY-MM-DD"` (local), `addDays(key, n) → key`, and day comparison on keys (plain string compare works for this format).
2. **`parseQuickAdd(text, todayKey, projects) → { title, due, priority, projectName }`**
   - Tokens are split on whitespace. Recognised tokens are removed from the title. The remaining tokens are joined with single spaces and trimmed.
   - Priority: a token matching `/^p[1-4]$/i` sets the priority. The last one wins. Default is 4.
   - Project: a token `#Name` sets `projectName` to `Name`, without the `#`. The last one wins. It is matched case-insensitively against existing projects, and the result uses the existing project's canonical name. If no project matches, `projectName` is the typed name, and the app creates that project on submit (Todoist-ish and friendlier than dropping it). With no `#` token, `projectName` is `null`, and the app uses the current project view's project, or Inbox in any other view.
   - Due date, case-insensitive. The last one wins:
     - `today` → today, `tomorrow` / `tmr` → today + 1
     - weekday names `mon`…`sun` and `monday`…`sunday` → the next occurrence strictly after today (so "friday" on a Friday means in 7 days)
     - `next week` (two tokens) → today + 7
     - ISO `YYYY-MM-DD` (it must be a valid calendar date)
   - A title that would end up empty (for example the input "p1") means: don't create a task. Return `title: ""` and let the caller reject it.
   - Example: `parseQuickAdd("Pay rent tomorrow p1 #Home", "2026-12-03", [{name:"Inbox"},{name:"Home"}])` → `{ title: "Pay rent", due: "2026-12-04", priority: 1, projectName: "Home" }`.
3. **Sorting: `sortTasks(tasks)`** returns a new array. Order by priority ascending (p1 first), then due ascending with no-due-date last, then `createdAt` ascending. It doesn't mutate its input.
4. **View filters**, each returning sorted, **incomplete** tasks unless stated otherwise:
   - `inboxView(tasks)`: tasks with `projectId === "inbox"`.
   - `todayView(tasks, today)`: tasks with `due <= today`, each annotated or flagged with `overdue: due < today`. Overdue tasks come first as a group, then today's, and each group is sorted with `sortTasks`. (Either a flat list with an `overdue` flag or `{ overdue: [], today: [] }` is acceptable, as long as the tests pin it down.)
   - `upcomingView(tasks, today)`: tasks with `today <= due <= today + 6` (7 days including today), grouped by day as an ordered array of `{ date, tasks }`. It includes all 7 days, even empty ones, so the UI can show day headers. Overdue tasks are not included.
   - `projectView(tasks, projectId)`: that project's tasks.
   - Completed tasks: every view hides them by default. A project or inbox view may offer a "show completed" toggle. Optional, and not required.
5. **State operations** (pure, they return new state): `addProject(state, name, id)`, `addTask(state, fields)`, `toggleTask(state, id)`, `deleteTask(state, id)`. Adding a task to a non-existent `projectId` falls back to Inbox.
6. **Normalisation:** `normalizeState(raw) → state` accepts `null`, garbage or partial objects and returns a valid state with Inbox present. `storage.js` uses it on load, so corrupt localStorage never crashes the app.

## UI

- **Layout:** a left sidebar and a main pane. The sidebar has the fixed views Inbox, Today, Upcoming (each with a count of open tasks), then a "Projects" heading with the user's projects (count each), then an "+ Add project" control (an inline input, where Enter adds and Esc cancels). Inbox appears among the fixed views, not repeated under Projects.
- **Main pane:** the view title, then the quick-add input at the top ("Add task, e.g. Pay rent tomorrow p1 #Home"). Enter submits and clears the input. The input keeps focus so the user can add several tasks in a row. After a quick add, the task is visible if it belongs to the current view. If it doesn't, the app shows a brief non-blocking note (for example "Added to Home") so the task doesn't seem lost.
- **Task row:** a round checkbox whose border colour shows the priority (p1 red `#d1453b`, p2 orange `#eb8909`, p3 blue `#246fe0`, p4 grey), the title, the due date label, the project name (in views other than that project's), and a delete button that appears on hover or focus. Clicking the circle toggles done: the task is struck through, then drops out of the open views (immediately or after a short delay, either is fine). Delete removes the task with no confirmation.
- **Due labels:** "Today", "Tomorrow", a weekday name for dates within the next 7 days, otherwise a short date such as "Dec 12". Overdue dates are shown in red.
- **Today view:** an "Overdue" section (red heading) above a "Today" section. Overdue rows have red due labels.
- **Upcoming view:** 7 day headers (for example "Thu Dec 3 · Today"), each with its tasks, or nothing under it when there are none.
- **Empty states:** a short friendly line when a view has no tasks.
- **Look:** a light theme, white main pane, light grey sidebar (around `#fafafa`), red accent `#db4c3f` for the active nav item and primary actions, a system font stack, generous spacing, subtle row dividers, and a hover highlight. The page must not need any network fetch beyond its own files.
- **Accessibility basics:** checkboxes are `<button>`s or real checkboxes with an accessible label ("Complete task: <title>"), delete has an aria-label, and everything works with the keyboard (Tab and Enter).
- **Persistence:** every change saves to localStorage under the key `"todoist-lite:v1"`. A reload restores the state, and the current view may be remembered.

## Acceptance criteria

1. `bun test` passes and includes tests in `src/tasks.test.js` that cover:
   - quick-add: the issue's example; each date keyword (today, tomorrow, a weekday, including same-weekday → +7, next week, ISO, invalid ISO left in the title); priority default and override; project matching that is case-insensitive and preserves the canonical name; an unknown project; extra whitespace; a title-empty input
   - sorting: priority, then due (null last), then createdAt; input not mutated
   - todayView: overdue vs today split, future and completed excluded
   - upcomingView: 7 groups, boundary days included (today and today+6), today+7 excluded, overdue excluded
   - inbox and project views; state ops (add, toggle twice, delete, addTask to an unknown project falls back to Inbox, duplicate project rejected)
   - normalizeState on null, garbage and missing-Inbox input
   - date helpers across a month and year boundary (`addDays("2026-12-31", 1) === "2027-01-01"`)
2. `src/tasks.js` imports nothing from the DOM and doesn't touch `localStorage`, `document`, `window` or argument-less `new Date()`.
3. With `bun serve.js` running, opening http://localhost:4317 shows the app with no console errors, and a manual run-through works: add a project; quick-add "Pay rent tomorrow p1 #Home" puts a red-circled task under Home and in Upcoming tomorrow; complete, uncomplete and delete work; a task due yesterday shows in Today under Overdue in red; a reload keeps everything.
4. No dependencies are added, there's no build step, and `package.json` has no new deps.

## Notes for the implementer

- Keep `app.js` dumb: compute view data with `tasks.js`, then render. Re-rendering the whole main pane on each change is fine at this scale.
- Pass `todayKey(new Date())` from the app into the pure functions.
- Escape task titles when rendering (use `textContent`, not `innerHTML` with user text).
