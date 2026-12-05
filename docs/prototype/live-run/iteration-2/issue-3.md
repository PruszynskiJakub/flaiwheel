---
id: 3
title: Rebuild the UI with shadcn/ui
labels: [flaiwheel]
assignee: you
state: open
---
Iteration 2 of the task app: replace the hand-written UI with shadcn/ui, keeping every behaviour.

Must have:
- React + TypeScript + Vite + Tailwind CSS, with shadcn/ui components added the shadcn way (generated source in src/components/ui, `components.json` present). Use at least: Button, Input, Checkbox (round, coloured by priority), Badge (project and due labels), Separator, a Sidebar or a sidebar built from shadcn primitives, Dialog or Popover for adding a project, and Sonner for toasts (with Undo on complete).
- Keep the pure logic module `src/tasks.js` (or move it to TypeScript) and its `bun test` tests. The React app calls it and adds no task logic of its own.
- All views and features from issue #1 still work: Inbox, Today (overdue first, in red), Upcoming (7 days), projects, quick add ("Pay rent tomorrow p1 #Home"), complete/uncomplete/delete, localStorage persistence (keep the key `todoist-lite:v1` so existing data survives).
- `bun run build` produces `dist/`, and `bun serve.js` serves the built app at http://localhost:4317 (change serve.js as needed, return 404 for missing files).
- Fix the open review finding F1 from issue #1: clicking a task's circle twice quickly must not re-open it or show two toasts.
- Keep these accessible names, which tests and tools rely on: the quick-add input is labelled "Add task"; sidebar items are buttons whose text is the view or project name; each task's checkbox is labelled "Complete task: <title>"; delete is labelled "Delete task: <title>".
- Look: clean and modern shadcn defaults (neutral base colour), light theme, with Todoist red (#db4c3f) as the primary colour.
