# Iteration 2: rebuild the UI with shadcn/ui

Same sandbox, same flaiwheel, same briefs as iteration 1. [Issue #3](issue-3.md) asked to rebuild the UI with React, Vite, Tailwind and shadcn/ui, keeping every behaviour and fixing finding F1 from iteration 1 (a double click re-opens the task). The check became `bun install && bun test && bun run build`.

| Step | Who | Result |
|---|---|---|
| is-3-r1 planner | claude, 8 turns, 82 s, $0.58 | A 14 KB spec ([spec-is-3.md](spec-is-3.md)) with a section on F1 and a table of accessible names |
| Spec gate | owner | approved |
| is-3-r2 implementer | claude, 36 turns, 427 s, $1.69 | Commit 4553871: 41 files, +2698/−450. Components added with `bunx shadcn@latest add`; new pure helpers (`setTaskDone` for F1) with tests; 43 tests. The check passed at tree fbd880e. It tested the app itself in headless Chrome. [Handoff](is-3-r2.md). |
| is-3-r3 reviewer | claude, 9 turns, 57 s, $0.57 | No findings. It ran the check in a scratch copy and curled serve.js, but did not open a browser. [Handoff](is-3-r3.md). |
| Publish, ready gate, merge | runtime, then the owner | PR #2 opened by the runtime, approved, merged by the owner; is-3 closed |

## Proof

[drive.ts](drive.ts) runs against a clean clone of `story/is-3` after `bun install && bun run build`. It finds elements by the accessible names the spec fixed, not by CSS classes.
- The browser reported no errors, and the 404 for `/favicon.ico` is now correct.
- F1 is fixed: a double click on "Complete task: Pay rent" gives exactly one "Task completed" toast, and the task stays done.
- A reload restores every task and the project added through the dialog.

![](screens/03-today-overdue.png)
![](screens/04-upcoming.png)
![](screens/06-home-after-complete.png)
![](screens/07-add-project-dialog.png)

## What this iteration added to the findings

- **Handoffs appeared, but nothing asked for them.** Both agents wrote handoffs on their own initiative this time, while in iteration 1 neither did. That is luck, not design, so the brief should ask for them.
- **The shadcn CLI wrote `import { cn } from "cn"`, and the implementer caught and fixed it.** The check would have caught it too, since the build would fail.
- **The reviewer still didn't open a browser.** It is the same gap as in iteration 1. A UI check through the Check door is still the fix.
