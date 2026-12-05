# Spec: Epic is-7, labels, search and filters

## Goal

Give tasks a second way to be organised besides projects (labels), a way to find them (search), and ad-hoc queries (filters), in Todoist Lite. All rules live in the pure module `src/tasks.js` with `bun test` tests; React only renders and dispatches.

## What exists today (base: main at b7c48c3)

- Stack: React 19 + TypeScript + Vite + Tailwind + shadcn/ui, run with bun. Check: `bun install && bun test && bun run build` (`bunfig.toml` sets the test root to `src`).
- `src/tasks.js` (+ types in `src/tasks.d.ts`): pure logic. Date helpers; `parseQuickAdd(text, today, projects)` returning `{ title, due, priority, projectName, recurrence }`; sorting (`sortTasks`: priority asc, due asc with no-due last, createdAt asc); views (`projectView`, `completedView`, `todayView`, `upcomingView`, `counts`); view keys `"inbox" | "today" | "upcoming" | "project:<id>"` with `viewProjectId` and `isTaskInView(task, view, today)`; state ops (`addProject`, `addTask`, `setTaskDone`, `completeTask`, `deleteTask`, ...); `normalizeState(raw)` repairs anything loaded.
- Task shape: `{ id, title, projectId, due, priority, done, createdAt, recurrence }`. State: `{ version: 1, projects, tasks }`.
- `src/storage.js` (+ `storage.d.ts`): localStorage key `todoist-lite:v1` for state (through `normalizeState`), `todoist-lite:view` for the current view.
- `src/hooks/useAppState.ts`: state, current view (an unknown stored view falls back to `"inbox"`), `showCompleted`, `quickAdd` (adds the parsed project, else the current view's project; toasts "Added to X" when the new task is not in the current view), completion with Undo toasts.
- `src/App.tsx`: sidebar + header `<h1>{viewTitle(view, state)}</h1>` + `QuickAdd` (input named "Add task") + `MainView`.
- `src/components/AppSidebar.tsx`: fixed nav (Inbox, Today, Upcoming), "Projects" group with `NavItem` buttons named by the project and an aria-hidden count badge, "Add project" dialog, theme radiogroup "Theme" in the footer.
- `src/components/views/MainView.tsx`: `viewTitle`; Today, Upcoming and project views; project views have a "Show completed (n)" / "Hide completed (n)" toggle.
- `src/components/TaskRow.tsx`: checkbox named "Complete task: <title>" / "Mark incomplete: <title>", delete button "Delete task: <title>", badges for due date, recurrence and project.
- Tests: `src/tasks.test.js`, `src/tasks.ui-helpers.test.js`, `src/tasks.recurrence.test.js`, `src/theme.test.js`, `src/smoke.test.js`. Some use exact-shape `toEqual` on parsed quick adds and task objects (e.g. `src/tasks.test.js:55`, `:60`, `:199`, `:236`; `src/tasks.recurrence.test.js:23`).

## Out of scope

- Label colours, manual label ordering, favourites, saved or named filters (only the last filter query is remembered).
- Editing a task's labels after it is created (other than through renaming or deleting a label).
- Filter terms beyond `p1`-`p4`, `today`, `overdue`, `#Project`, `@label`; no parentheses, negation or `&`.
- Searching anything other than the title. Persisting the search text across reloads.
- Changing the storage key or the `version` field.

## Constraints

- All logic (parsing `@label`, label lists and counts, rename/delete, search matching and highlighting, the `/` shortcut decision, filter parsing and evaluation, view-key handling) lives in `src/tasks.js`, typed in `src/tasks.d.ts`, covered by `bun test` tests. Components and hooks only render, hold UI state and call these functions.
- Pure functions never mutate their input and never read the clock or storage; "today" is passed in.
- Every existing feature keeps working. Existing tests keep passing; the only edit allowed to an existing test is adding the new `labels` field to an exact-shape expectation (`toEqual` on a parsed quick add or a task object), which the issue's "add the field with a default" makes unavoidable. No existing assertion is removed or weakened. New tests go in new files (e.g. `src/tasks.labels.test.js`, `src/tasks.search.test.js`, `src/tasks.filters.test.js`).
- Existing accessible names stay exactly the same ("Add task", "Inbox", "Today", "Upcoming", project buttons, "Add project", "Theme", "Complete task: ...", "Mark incomplete: ...", "Delete task: ...", "Show completed (n)").
- New controls have accessible names: search input "Search tasks"; filter input "Filter query"; each sidebar label item is a button whose accessible name is exactly the label name (count badge aria-hidden, as for projects); "Rename label"; "Delete label"; the rename input "Label name".
- Stored data without labels loads unchanged apart from `labels: []` on each task.
- Follow the existing code style (shadcn components, lucide icons, `cn`, small components). No new dependencies.

## Design

### Labels data model

- A label is a name stored on the task: `task.labels: string[]`. There is no separate label list; the set of labels is derived from all tasks (open and done). A label disappears when no task carries it.
- Label names are non-empty, contain no whitespace, are stored without a leading `@`, and are unique on a task case-insensitively. Label identity is case-insensitive everywhere (`@Home` and `@home` are the same label); the canonical spelling is the first one `allLabels` meets.
- `normalizeLabels(list)`: keeps strings, trims, strips one leading `@`, drops empty or whitespace-containing names, de-duplicates case-insensitively keeping the first; order preserved; a non-array gives `[]`.
- `addTask` takes an optional `labels` field (normalised; default `[]`). `normalizeState` gives every task `labels: normalizeLabels(t.labels)`.
- `allLabels(state)`: unique label names (case-insensitive) across all tasks, in task order for the canonical spelling, sorted case-insensitively.
- `parseQuickAdd(text, today, projects = [], labels = [])` also returns `labels: string[]`: every token `@name` with at least one character after `@` is removed from the title and becomes a label; a name equal case-insensitively to an entry of `labels` takes that entry's spelling; duplicates collapse (first kept). A lone `@` stays in the title. "Buy milk tomorrow @errands @home p2" gives title "Buy milk", labels `["errands", "home"]`, priority 2, due tomorrow.
- `useAppState.quickAdd` passes `allLabels(state)` and stores the parsed labels.
- `TaskRow` shows one badge per label, text `@<name>`, after the project badge (outline variant, muted, like the recurrence badge).

### Label views

- View key `"label:<name>"`; `viewLabel(view)` returns the name or `null`. `viewProjectId` still returns `null` for it. A stored label view is valid only while the label exists (case-insensitive match against `allLabels`); otherwise the view falls back to `"inbox"` as today.
- `labelCounts(state)`: `{ [canonicalName]: number of open tasks with that label }` for every label of `allLabels` (0 included). `counts()` is unchanged.
- `labelView(tasks, name)`: open tasks with the label (case-insensitive), sorted by `sortTasks`; `completedLabelView(tasks, name)`: done tasks with the label, sorted.
- `isTaskInView(task, "label:<name>", today)` is true for an open task with that label.
- `renameLabel(state, from, to)`: `to` is trimmed and one leading `@` stripped; if it is empty or contains whitespace, or no task has `from`, the same state object is returned. Otherwise every task's `from` (case-insensitive) becomes `to`, then each task's labels are de-duplicated (renaming onto an existing label merges them).
- `deleteLabel(state, name)`: removes the label (case-insensitive) from every task; tasks stay. Same state object if no task had it.
- Quick add in a label view adds the view's label to the parsed labels; the task goes to the parsed project or Inbox.
- Sidebar: a "Labels" group after "Projects" listing `allLabels` as `NavItem`s (lucide `Tag` icon, accessible name = label name, count badge = open count when > 0). The group is shown only when at least one label exists.
- Label view: the h1 title is `@<name>`; under the header, two buttons "Rename label" and "Delete label". Rename opens a dialog with an input labelled "Label name" (prefilled) and a "Save" button; an invalid name changes nothing and leaves the dialog open; on success the view moves to `label:<new canonical name>`. Delete opens a confirm dialog (title "Delete label", button "Delete"); on confirm the label is removed from all tasks, the view goes to Inbox and a toast says `Label "<name>" deleted`. Below: the open tasks (empty text "No open tasks with this label."), then the "Show completed (n)" toggle exactly as in project views.

### Search

- `searchTasks(tasks, query)`: the query is trimmed; empty gives `[]`. Otherwise tasks whose title contains the query case-insensitively: open ones sorted by `sortTasks`, followed by done ones sorted by `sortTasks`.
- `highlightParts(title, query)`: `[{ text, match }]` segments in order whose texts concatenate to the title, each non-overlapping case-insensitive occurrence of the trimmed query being a `match: true` segment, no empty segments. An empty query gives `[{ text: title, match: false }]`.
- `isSearchShortcut({ key, ctrlKey, metaKey, altKey, targetTag, targetEditable })`: true only when `key === "/"`, no ctrl/meta/alt, `targetTag` is not `INPUT`, `TEXTAREA` or `SELECT`, and `targetEditable` is false.
- Sidebar header: an input with accessible name "Search tasks" (placeholder "Search", lucide `Search` icon). Typing updates the in-memory search text held in `useAppState` and, when the text is non-empty, switches to the `"search"` view. A document keydown listener focuses the input and prevents the default when `isSearchShortcut` returns true.
- View key `"search"` is a valid stored view; title "Search". It lists `searchTasks(state.tasks, text)` with each title rendered from `highlightParts`, matches inside `<mark>`. Empty text shows "Type in the search box to find tasks."; no hits shows `No tasks match "<text>".` Rows complete, reopen and delete as elsewhere. `isTaskInView(task, "search", today)` is false (quick add there goes to Inbox with the usual toast).
- `TaskRow` gets an optional prop for highlight segments; without it the row renders exactly as before.

### Filters

- Grammar: the query is trimmed and split on `|` into alternatives; each alternative is split on whitespace into terms; a task matches if all terms of at least one alternative hold. Terms (case-insensitive): `p1`-`p4` (priority equals), `today` (due equals today), `overdue` (due before today), `#Name` (the task's project name equals Name case-insensitively, Inbox included; single-word names only), `@name` (the task has that label, case-insensitive).
- `parseFilter(text)`: `{ ok: true, groups: Term[][] }` or `{ ok: false, error: string }`. An empty or whitespace-only query gives `{ ok: true, groups: [] }` (matches nothing). An empty alternative (e.g. `p1 |`) gives error `Empty filter part`; an unknown term `foo` gives `Unknown filter term: foo`; a bare `#` or `@` is an unknown term.
- `matchesFilter(task, groups, state, today)`: as above; done tasks never match.
- `filterView(state, query, today)`: `{ error: string | null, tasks: Task[] }`, the open matching tasks sorted by `sortTasks` (empty on error or empty query).
- `src/storage.js` (+ `storage.d.ts`): `loadFilter()` / `saveFilter(query)` on key `todoist-lite:filter`; missing or unavailable storage gives `""` and never throws.
- Sidebar fixed nav gets "Filters" (lucide `Filter` icon) after "Upcoming", no count. View key `"filters"` is valid; title "Filters". The view shows an input with accessible name "Filter query" (placeholder `@errands today | p1`), initialised from `loadFilter()` and saved on every change; below it, the error text (`role="alert"`), or the matching tasks, or "No tasks match this filter." when valid and empty, or a short syntax hint when the query is empty. `isTaskInView(task, "filters", today)` is false.

## Plan and slices

1. s1, labels model: `normalizeLabels`, `allLabels`, labels in `addTask`/`normalizeState`/`parseQuickAdd`, types, `useAppState.quickAdd`, TaskRow badges; add `labels` to existing exact-shape expectations; new tests.
2. s2, label views (after s1): `viewLabel`, `labelCounts`, `labelView`, `completedLabelView`, `renameLabel`, `deleteLabel`, `isTaskInView` for labels; Labels sidebar group, label view with rename/delete, view validation, quick add in a label view.
3. s3, search (after s1): `searchTasks`, `highlightParts`, `isSearchShortcut`; search box, `/` shortcut, Search view.
4. s4, filters (after s1): `parseFilter`, `matchesFilter`, `filterView`, `loadFilter`/`saveFilter`; Filters nav item and view.

s2, s3 and s4 each depend on s1 only: they need its labels model (s3 and s4 show label badges on result rows, s4's `@label` term matches task labels), not each other's code. They may build in parallel; each appends new functions to `tasks.js`/`tasks.d.ts` and adds its own sidebar section and view case in `useAppState.ts`, `AppSidebar.tsx` and `MainView.tsx`. A merge conflict there is resolved by a rework of the later slice, keeping the other slices' additions.

## Acceptance criteria

1. (unit) `parseQuickAdd("Buy milk tomorrow @errands @home p2", today)` returns title "Buy milk", labels `["errands", "home"]`, priority 2, due tomorrow; `@Errands` with existing label `errands` gives `"errands"`; repeated labels collapse; a lone `@` stays in the title; text without labels gives `labels: []`. [s1]
2. (unit) `addTask` stores normalised `labels` (default `[]`); `normalizeState` gives `labels: []` to tasks stored without the field and repairs garbage labels (non-strings, empty, whitespace, duplicates, leading `@`); `allLabels` returns unique names sorted case-insensitively across open and done tasks. [s1]
3. (app) Quick add "Buy milk tomorrow @errands @home p2" creates "Buy milk" whose row shows badges `@errands` and `@home`; they survive a reload; data saved before this change (no `labels`) still loads and shows all tasks. [s1]
4. (unit) `labelCounts`, `labelView`, `completedLabelView`, `viewLabel` and `isTaskInView` for `label:<name>` behave as in Design (case-insensitive, open-only counts, sorted like other views). [s2]
5. (unit) `renameLabel` renames on every task, merges onto an existing label without duplicates, and returns the same state for an empty/whitespace name or unknown label; `deleteLabel` removes the label from every task and keeps the tasks; neither mutates its input. [s2]
6. (app) The sidebar shows a "Labels" group whose items are buttons named exactly by the label, with open-task counts; clicking one opens a view titled `@<name>` listing its open tasks sorted as elsewhere, with "Show completed (n)" for done ones; quick add in that view adds the label to the new task. [s2]
7. (app) "Rename label" renames the label on all its tasks and the view follows the new name; "Delete label" (after confirming) removes the label from its tasks, keeps the tasks, and returns to Inbox; a stored view of a label that no longer exists falls back to Inbox. [s2]
8. (unit) `searchTasks` matches titles case-insensitively, puts open tasks (sorted) before done ones (sorted), and returns `[]` for an empty/whitespace query; `highlightParts` segments concatenate to the title and mark every case-insensitive occurrence; `isSearchShortcut` is true only for a plain `/` outside inputs, textareas, selects and contenteditables. [s3]
9. (app) Typing in the sidebar input "Search tasks" shows the Search view with matching tasks, open first then completed, the matched text inside a `<mark>`; pressing `/` while no field is focused focuses the search input without typing `/`; typing `/` in "Add task" inserts a `/`. [s3]
10. (unit) `parseFilter` accepts `p1`-`p4`, `today`, `overdue`, `#Project`, `@label` joined by spaces and `|`, case-insensitively, and reports `Unknown filter term: <t>` and `Empty filter part`; `matchesFilter`/`filterView` return open matching tasks sorted, e.g. `@errands today | p1` matches open tasks that are (labelled errands and due today) or priority 1. [s4]
11. (unit) `loadFilter`/`saveFilter` round-trip through `todoist-lite:filter` and never throw when storage is missing or throws. [s4]
12. (app) The sidebar has a "Filters" item; its view has an input named "Filter query"; typing `@errands today | p1` lists the matching open tasks; an invalid query shows its error; after a reload the Filters view shows the last query and its results. [s4]
13. (diff) All new logic is in `src/tasks.js` (and `storage.js` for the filter key) with types in `tasks.d.ts`; components and hooks contain no parsing, matching or counting rules; existing tests are unchanged except for adding `labels` to exact-shape expectations. [s1, s2, s3, s4]
14. (app) Existing features still work with unchanged accessible names: quick add with date, priority, project and recurrence; Today; Upcoming; projects with Show completed; completion with Undo; delete; add project; theme switcher. `bun install && bun test && bun run build` passes. [s1, s2, s3, s4]
