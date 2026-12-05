# Spec: is-3 — Rebuild the UI with shadcn/ui

Source: issue #3. Builds on is-1 (merged in `1d33ccf`).

## Repo today

- `index.html` (repo root) loads `src/styles.css` and `src/app.js`. There are no dependencies and no build step.
- `src/tasks.js`: the pure logic module. It exports `todayKey`, `addDays`, `isValidKey`, `dueLabel`, `dayHeader`, `parseQuickAdd`, `sortTasks`, `inboxView`, `projectView`, `todayView` (returns `{overdue, today}`), `upcomingView` (7 `{date, tasks}` groups), `counts`, `emptyState`, `findProjectByName`, `addProject`, `addTask`, `toggleTask`, `deleteTask`, `normalizeState`, and `INBOX_ID`. `src/tasks.test.js` tests it.
- `src/storage.js`: `loadState` and `saveState` use the key `todoist-lite:v1`. `loadView` and `saveView` use the key `todoist-lite:view`.
- `src/app.js` renders the DOM by hand. `src/styles.css` holds the styles.
- `serve.js` serves repo-root files and never returns a 404.
- `package.json` has the scripts `test` and `serve`.
- The check that gates this story is `bun install && bun test && bun run build`.

## Goal

Replace the hand-written UI with a React + TypeScript + Vite + Tailwind app that uses shadcn/ui components. Every behaviour from is-1 stays the same, and the F1 double-click bug gets fixed. The task logic stays in the pure module.

## Out of scope

- Dark mode or a theme toggle (issue #2).
- New task features: editing a task, renaming or deleting projects, drag and drop, recurring tasks, labels.
- Routing libraries and state libraries (Redux, Zustand and the like). React state plus the existing modules is enough.
- Browser end-to-end tests. They are welcome but not required.

## Stack and layout

- **Tooling:** Vite + React 18 or 19 + TypeScript + Tailwind CSS. Use Tailwind v4 with `@tailwindcss/vite`, or v3 with PostCSS, whichever the current shadcn CLI generates. Use Bun as the package manager and commit `bun.lock`.
- **shadcn the shadcn way:**
  - `components.json` sits at the repo root, with `style` "new-york" (or the CLI default), `baseColor` "neutral", the `@/` alias pointing to `src/`, and `ui` → `@/components/ui`.
  - Component source lives in `src/components/ui/*.tsx`, as the CLI generates it (`bunx shadcn@latest add …`). Small local edits to that source are fine, for example making the checkbox round.
  - `src/lib/utils.ts` holds `cn`.
  - Required components: `button`, `input`, `checkbox`, `badge`, `separator`, `sidebar` (or a sidebar built from shadcn primitives), `dialog` or `popover` (for adding a project), and `sonner`. Pull in their dependencies (`tooltip`, `sheet`, `skeleton` and so on for `sidebar`) as the CLI adds them.
  - If the CLI can't reach the network, writing those files by hand from the shadcn registry source is acceptable, as long as the result looks like CLI output.
- **`package.json` scripts:**
  - `"dev": "vite"`
  - `"build": "tsc -b && vite build"`. Plain `vite build` is acceptable if `tsc` is noisy over the generated code, but the app code must type-check.
  - `"test": "bun test"`
  - `"serve": "bun serve.js"`
- **`bun test` scope:** it must run only the unit tests, not pick up anything under `node_modules` or `dist`. Bun's default already excludes these. If Vite or other config files get collected, add a `bunfig.toml` with `[test] root = "src"`.
- **`index.html`:** the Vite entry at the repo root. It contains `<div id="root">` and `<script type="module" src="/src/main.tsx">`. The title stays "Todoist Lite".
- **Remove** the old `src/app.js` and `src/styles.css`. Keep `src/smoke.test.js` or delete it, either is fine.
- **`.gitignore`:** `node_modules/` and `dist/`.

Suggested files. The names are a guide; the boundaries are what matters.

| File | Role |
|---|---|
| `src/main.tsx` | Mounts `<App/>`, imports `index.css` |
| `src/index.css` | Tailwind and shadcn theme variables |
| `src/App.tsx` | Layout: `SidebarProvider`, `AppSidebar`, main pane, `<Toaster/>` |
| `src/components/AppSidebar.tsx` | Fixed views, the projects list, and the add-project dialog |
| `src/components/QuickAdd.tsx` | The quick-add form |
| `src/components/TaskList.tsx`, `TaskRow.tsx` | Task rendering |
| `src/components/views/*.tsx` | Inbox/Project, Today, and Upcoming views (optional split) |
| `src/hooks/useAppState.ts` | Holds state, persists via `storage`, and exposes actions that call `tasks` functions |
| `src/tasks.js` (or `.ts`) | The pure logic module, unchanged in behaviour |
| `src/storage.js` (or `.ts`) | Unchanged in behaviour |

## The pure module stays the source of truth

- Keep `src/tasks.js` as is, or convert it to `src/tasks.ts` with the same exports and behaviour. If you convert it, `tasks.test.js` (or `.ts`) must still pass unchanged apart from the import path. You may add a `tasks.d.ts` for typing instead of converting.
- **The React code adds no task logic of its own.** Quick-add parsing, view filtering, sorting, counts, due labels, day headers, add, toggle and delete, and normalisation all come from `tasks`. React components only render and dispatch. "Today" is `todayKey(new Date())` in the app layer. IDs come from `crypto.randomUUID()` with a fallback, as today.
- New pure behaviour needed for the F1 fix goes into `tasks` with a test (see "F1" below). Keep it small; the fix may also need no new pure code at all.
- All existing tests keep passing.

## Persistence

- State keeps the localStorage key `todoist-lite:v1` and the same shape (`{version:1, projects, tasks}`). Data saved by the is-1 app loads unchanged.
- The current view keeps being remembered under `todoist-lite:view`, with the same values: `inbox`, `today`, `upcoming`, `project:<id>`. An unknown project id falls back to Inbox.
- Save on every state change.

## UI and behaviour

Behaviour is identical to is-1 unless stated. The required accessible names are listed in full under "Accessible names" below.

### Layout

- **Sidebar.** Use the shadcn `Sidebar` with `SidebarMenu` and `SidebarMenuButton`.
  - Brand line "Todoist Lite".
  - Fixed views Inbox, Today and Upcoming, each with a count of open tasks (`SidebarMenuBadge`; hide it when the count is 0).
  - A `Separator`, or a `SidebarGroupLabel` "Projects", then the user's projects with counts. Inbox is not repeated under Projects.
  - The active item is highlighted (`isActive`) and has `aria-current="page"`.
  - Each sidebar item is a `<button>` whose accessible name is exactly the view or project name. The count must not become part of the name: give the count element `aria-hidden="true"`, or keep it outside the button. Icons are `aria-hidden`.
  - Collapsing the sidebar on mobile through the shadcn sheet is fine but not required.
- **Add project.** An "Add project" button opens a `Dialog` or `Popover`. Inside are an `Input` (label "Project name") and a submit `Button`.
  - Enter submits and Esc closes.
  - An empty name does nothing: keep the dialog open, or close it with nothing created.
  - A duplicate name (case-insensitive) shows a toast saying `"<Name>" already exists` and switches to the existing project.
  - On success the dialog closes and the app switches to the new project's view.
- **Main pane:** an `h1` with the view title, then the quick-add form.
  - The input is a shadcn `Input` with a "+" affordance and the placeholder "Add task, e.g. Pay rent tomorrow p1 #Home".
  - Enter submits and clears the input, and focus stays in the input. Rules as in is-1:
    - An empty title shows the toast "A task needs a title", unless the input was blank.
    - `#NewName` creates the project.
    - With no `#`, the task goes to the current project, or to Inbox in Today and Upcoming.
    - If the new task isn't visible in the current view, toast "Added to <Project>".
  - The input has focus on page load.

### Task row

- A shadcn `Checkbox`, made round (`rounded-full`), with its border colour, and its checked fill, by priority:
  - p1 `#d1453b`
  - p2 `#eb8909`
  - p3 `#246fe0`
  - p4 neutral grey
- The title, then a meta line of `Badge`s:
  - The due label (`dueLabel`). Overdue labels are red (the destructive or red variant, or red text).
  - The project name `# Project`, shown in every view except that project's own view.
- A delete `Button` (ghost, icon size, an `X`/`Trash` lucide icon). It is visible on row hover or focus-within and stays reachable by keyboard.
- Rows are separated by `Separator` (or a border).
- Use semantic list markup (`ul`/`li`).

### Complete and uncomplete

- Clicking an open task's checkbox completes it:
  - The row shows checked and struck through for about 350 ms, then leaves the open views.
  - Sonner shows the toast "Task completed" with an **Undo** action. Undo reopens the task.
- Clicking a completed task's checkbox, in "Show completed", reopens it immediately with no toast.

### Delete

Delete removes the task immediately with no confirmation, shows the toast "Task deleted", and returns focus to the quick-add input.

### Views

- **Inbox / project:**
  - Open tasks, sorted.
  - An empty-state line: "Your inbox is empty. Add a task above." or "No tasks in this project yet. Add one above."
  - When the project has completed tasks, a "Show completed (n)" / "Hide completed (n)" ghost `Button` with `aria-expanded`. It reveals the completed tasks, which are checked and struck through. It resets when the view changes.
- **Today:**
  - An "Overdue" section with a red heading, first, when it is non-empty. Overdue due labels are red.
  - Then a "Today · <Ddd Mon D>" section.
  - Empty states: "All clear for today. Enjoy your day!" when nothing is due, and "Nothing else due today." when only overdue tasks exist.
- **Upcoming:** 7 day headers from `dayHeader` (for example "Thu Dec 3 · Today"), each followed by its tasks or nothing.
- **Day rollover:** re-render when the local date changes while the tab is open. A 60 s interval check is fine.

### Toasts

- Use shadcn `sonner` (`<Toaster />` mounted once, `toast()` from `sonner`).
- They are non-blocking and auto-dismiss after about 4 s.
- Toasts must not hide the quick-add input. Put the `Toaster` at the bottom.

## F1: double-click on the checkbox

Bug in is-1: `onToggle` reads the `task` captured at render time and schedules `toggleTask` after 350 ms. A second click within that window schedules a second toggle, so the task re-opens and two toasts appear.

Required behaviour:

- While a task is completing (inside the delay), further clicks on its checkbox do nothing. There must be no second toggle, no second toast, and no extra timer. Track the in-flight task ids in a ref or set. Also make the checkbox not toggle back visually.
- The delayed commit must set the task to done **idempotently**. It must not blindly flip the flag. Base it on the latest state, not on a value captured at render time.
  - Approach A: add a pure helper such as `setTaskDone(state, id, done)` to `tasks`, with tests.
  - Approach B: apply `toggleTask` through a functional state update only when the task is still open.
  - Approach A is preferred.
- Undo sets the task to not-done, again idempotently. Clicking Undo twice must not re-complete the task.
- If the task is deleted during the delay, the delayed commit does nothing and shows no toast.

## Look

- Use the shadcn defaults with the neutral base colour, in the light theme only.
- Set the primary colour to Todoist red `#db4c3f`, via `--primary` (and `--sidebar-primary` / `--ring` if you like) in `src/index.css`. Express it as oklch or hsl, whichever the generated CSS uses. `--primary-foreground` stays white. The active sidebar item and the primary buttons use it.
- Keep it clean: comfortable spacing, a max-width content column (about 720–800 px), and the system font stack or the shadcn default.

## Accessible names

These must hold exactly.

| Element | Accessible name |
|---|---|
| Quick-add input | "Add task" (`aria-label`) |
| Sidebar items | `<button>` whose name is exactly the view or project name ("Inbox", "Today", "Upcoming", "Home"…) |
| Task checkbox, open task | "Complete task: <title>" |
| Task checkbox, completed task | "Mark incomplete: <title>" (is-1 behaviour; the issue's required name applies to open tasks) |
| Delete button | "Delete task: <title>" |
| Add-project control | "Add project" (button); input "Project name" |

The shadcn `Checkbox` renders `<button role="checkbox" aria-checked>`. That is fine, and `aria-label` goes on it.

## Server

`serve.js` serves the built app from `dist/`:

- `/` → `dist/index.html`. Other paths map to `dist/<path>`.
- A missing file returns `404` with a short text body.
- It rejects path traversal (`..`), returning 404 or 403.
- The port is still `PORT ?? 4317`.
- If `dist/index.html` is missing, it logs a hint ("run `bun run build` first") and serves 404s; it does not crash.
- No SPA fallback is needed, because there is no client-side routing.

## Acceptance

1. `bun install && bun test && bun run build` passes from a clean checkout. `dist/index.html` and the hashed assets exist.
2. `bun serve.js` then a GET of `http://localhost:4317/` returns 200 HTML that references the built assets. Their GETs return 200, and `GET /nope.js` returns 404.
3. `components.json` exists, `src/components/ui/` contains button, input, checkbox, badge, separator, sidebar, dialog or popover, and sonner. The app imports them.
4. `src/tasks.*` has no React or DOM imports. `grep` over the React code finds no re-implementation of parsing, filtering or sorting; it calls the `tasks` exports.
5. Manually or by test: quick add of "Pay rent tomorrow p1 #Home" creates project Home and a p1 task due tomorrow with a red circle. Inbox, Today (overdue first, in red), Upcoming (7 headers), project views, complete with Undo, uncomplete via Show completed, and delete all work. Data saved by the is-1 build under `todoist-lite:v1` still loads.
6. F1: a fast double click on a checkbox leaves the task completed, with exactly one toast. If a pure helper was added, a unit test covers its idempotency.
7. The accessible names in the table above hold.
8. The look uses neutral shadcn defaults with the `#db4c3f` primary, in the light theme.
