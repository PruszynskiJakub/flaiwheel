# Iteration 3: dark mode, on the new briefs

The same sandbox, now running the briefs from commit 93f0340: a numbered "Your job" section with exact commands, a recipe for each role, a repo card, rules with their reasons, an ending for each role, and only the predicates each role moves. Two issues:
- **#4, "Dark mode" (story):** a short, real-sounding issue accepted from #2.
- **#5, "night theme pls" (unlabelled):** in effect a duplicate of #4.

Example briefs as the agents received them: [implementer](brief-implementer.md), [reviewer](brief-reviewer.md), [triager](brief-triager.md).

## What happened

| Step | Who | Result |
|---|---|---|
| is-5-r1 triager | claude, 8 turns, 37 s, $0.31 | `duplicate`, with the note "Duplicate of #2 … and its spec issue #4". Right. |
| is-4-r1 planner | claude, 8 turns, 78 s, $0.57 | A 10 KB [spec](spec-is-4.md). It has a "What exists today" section (base commit, files, token values) and 12 numbered criteria, each marked unit or app. It names #5 as out of scope and found the shadcn dark checkbox specificity trap ahead of time. |
| Spec gate | owner | approved |
| is-4-r2 implementer | claude, 23 turns, 236 s, $1.17 | 10 files, +280. It added `src/theme.js` with tests (53 tests in total), and the check passed at d4e82f8. The commit has **no AI trailer**. [Handoff](is-4-r2.md). |
| is-4-r3 reviewer | claude, 11 turns, 144 s, $0.73 | **It ran the app in Playwright.** It measured contrast for every criterion, emulated the OS colour scheme, tested the radiogroup by keyboard and checked first paint after a reload. It wrote one line of evidence per criterion and raised no findings. [Handoff](is-4-r3.md). |
| PR #3, ready gate, merge | runtime, then the owner | is-4 closed |

## Proof

[drive.ts](drive.ts) runs against a clean clone of `story/is-4`. It checked three things:
- With the OS set to dark and no stored choice, the app is dark (System).
- Choosing Light while the OS is dark gives light, and that survives a reload.
- Choosing Dark and reloading on a light OS gives dark from first paint, with `aria-checked` on Dark.

The browser reported no errors.

![](screens/01-dark-today-system.png)
![](screens/03-dark-complete-toast.png)
![](screens/04-dark-dialog.png)
![](screens/05-light-chosen-over-dark-os.png)

## Old briefs against new briefs

The work differs in each iteration, so the numbers show direction only. What changed in behaviour is the clearer result.

| | Iteration 1 (old) | Iteration 2 (old) | Iteration 3 (new) |
|---|---|---|---|
| Implementer turns, time | 17, 200 s | 36, 427 s | 23, 236 s |
| Reviewer turns, time | 9, 37 s | 9, 57 s | 11, 144 s |
| Reviewer ran the app | no (said so itself) | no (curl only) | **yes**: Playwright, contrast measured, keyboard tested |
| Reviewer gave evidence per criterion | no | partly | **yes**, a line per criterion |
| Spec grounded in the repo, criteria marked unit or app | partly, no | yes, no | **yes, yes** |
| Handoffs | none | both, unprompted | both, as the brief asks |
| AI trailer in the commit | yes | yes | **no** (the rule) |
| Triage note says why | no note | n/a | **yes**, names #4 |
| Refusals | 0 | 0 | 0 |

The reviewer took longer because it actually exercised the app. That is the time the old brief was skipping.

## New findings

1. **The reviewer's brief hit the 8 KB cap.** The inlined implementer handoff lost 1170 characters. The reviewer could still open the handoff file by its path, but inlining a long handoff crowds the brief. Fix: inline only a short handoff, and point at the file otherwise.
2. **The triage note doesn't reach the reporter.** The Publish door comments "Triage outcome: duplicate." without the note, so the reporter never learns that #4 covers their request. The note should go into the comment.
3. **"Your job" puts its steps before "why this run".** When it is a rework run, the reason should come first.
