# Live run: real `claude -p` agents on a throwaway todo repo

Date: 2026-12-03. A throwaway repo (`todo-sandbox`, a local bare remote, the local tracker and forge) with two issues:
- **#1:** "Build a Todoist-like task app", labelled `flaiwheel` and assigned. This started a `story`.
- **#2:** "dark mode??", unlabelled. This started a `triage`.

flaiwheel ran with `harness: claude` and `flaiwheel watch` as the heartbeat. Every agent run was a real headless Claude Code session. The only person in the loop was the owner: two gate approvals, and the merge, done by hand as the client.

## What happened

| Step | Who | Result |
|---|---|---|
| Intake | runtime | 2 subjects: is-1 (story), is-2 (triage) |
| is-2-r1 triager | claude, 4 turns, 16 s | `want.outcome accept`. The Publish door labelled the issue `triage:accept` and commented; the subject closed. |
| is-1-r1 planner | claude, 7 turns, 66 s | A 10 KB spec with acceptance criteria, then `want.seal` |
| Spec gate | owner | approved |
| is-1-r2 implementer | claude, 17 turns, 200 s | 6 files, about 990 lines, 32 tests. `want.check tests` passed at tree 490ee46. |
| is-1-r3 reviewer | claude, 9 turns, 37 s, read-only snapshot at 490ee46 | One non-blocking finding (F1: a double click on the complete circle within 350 ms re-opens the task) |
| Publish | runtime | All publish predicates held at 490ee46, so the runtime opened draft PR #1 itself |
| Ready gate | owner | approved; the Publish door marked the PR ready |
| Merge | owner, acting as the client | merged into main; the next tick recorded `pr.merged` and closed is-1 |

Agent cost as reported by Claude Code: about $2.16 in total.

## Proof: the merged app in a real browser

A headless Chrome script, driven over CDP, ran against a clean clone of the published `story/is-1` branch. It types eight tasks into quick-add, clicks through the views, completes a task and reloads the page.

| Screen | Shows |
|---|---|
| ![](screens/01-empty-inbox.png) | Empty Inbox |
| ![](screens/02-inbox-after-quick-add.png) | Inbox after quick-add; projects Home and Work were created from `#Home` and `#Work` |
| ![](screens/03-today-overdue.png) | Today: Overdue in red (a task due yesterday), then today's tasks, with circles coloured by priority |
| ![](screens/04-upcoming.png) | Upcoming: 7 day headers; "tomorrow", "tmr" and "friday" parsed correctly |
| ![](screens/05-project-home.png) | Project Home |
| ![](screens/06-home-after-complete.png) | After completing "Pay rent": an Undo toast, "Show completed (1)", counts updated |
| ![](screens/07-after-reload.png) | After a reload, everything is restored from localStorage |

The only browser errors were three 500 responses for `/favicon.ico`. They came from the sandbox's own `serve.js`, which has no not-found handling; the agents didn't write it.

## What the live run taught us

1. **One malformed issue stops every tick.** An empty `assignee` in issue #2 made `flaiwheel tick` exit 1 for every subject. Intake should skip a bad issue and notify, not stop.
2. **The claude harness needed four things to run headless** (fixed in this commit): a permission mode, an allowed-tools list per role (read-only roles get no Edit or Write), `--add-dir` for the run's brief folder and the subject folder (the spec lives outside the worktree), and removing the calling Claude Code session's `CLAUDECODE` / `CLAUDE_CODE_*` variables from the run's environment.
3. **`watch` output shows only the runtime's lines.** The agents' own entries (`want.*`, `end`, findings) reach the journal but not the watch log. An owner watching the heartbeat doesn't see them.
4. **The reviewer read the UI code but never ran it.** It said so itself; the implementer had tried the app in headless Chromium. A browser smoke check through the Check door would make the UI criterion evidence instead of a claim.
5. **Non-blocking findings disappear after merge.** F1 is real and still open, but nothing carries it forward. Non-blocking findings should become follow-up issues when a story closes.
6. **The local forge has no merge command.** The merge was done by hand, acting as the client.
7. **Agents add their own commit trailers** (`Co-Authored-By: Claude …`). For client repos, the wall or a policy should decide whether that's allowed.
8. **No agent used a skill or a subagent in iterations 1–3**, because the harness's `--allowedTools "Read Edit Write Glob Grep Bash"` left out Skill and Agent. "Agents may use skills freely" went untested until iteration 4 added them. Almost all work went through Bash (git, bun, the CLI, edits by heredoc).

## Later iterations

- [Iteration 2](iteration-2/README.md): rebuild the UI with shadcn/ui, on the same briefs.
- [Iteration 3](iteration-3/README.md): dark mode, on the step-by-step briefs; a triage duplicate.
- [Iteration 4](iteration-4/README.md): recurring tasks, on the protocol briefs and plugin skills. The owner rejects the first spec with a note; the bug where trees were stamped from the caller's folder is found and fixed.
- [Iteration 5](iteration-5/README.md): an epic sliced into four parallel slices, the first live run of fan-out ([FANOUT.md](../FANOUT.md)).

## What is kept here

Each iteration's README (the run, its proof and its findings), the screenshots it shows, and the briefs exactly as the agents received them in iterations 3 to 5 (plus the slice DAG of iteration 5).
