# Live run 7 findings: the GitHub tracker and forge (flaiwheel)

The github tracker and forge against the private sandbox `PruszynskiJakub/flaiwheel-gh-sandbox` (what was run: README.md). Every issue ended correctly and nothing was lost. Most findings are about speed. Status after ed33b06: fixed, spec question (NOTES.md "Spec questions"), no change, or open.

1. **fixed** — The base was checked over the network for every open issue on every tick: `ls-remote` then `fetch` per issue, 1.4–2.0 s each. Now one read per tick, and a fetch only when the base moved (src/adapters/remote-local.ts; test/integration/adapters.test.ts "the remote's round trips"). Re-verified live with #11 and #12: one `ls-remote` per tick, no fetch, ticks 5 s and 2 s.
2. **open** (partly fixed by 1) — Tick times were 12–42 s, and 84 s on the base-move tick. The per-PR `gh pr list` plus GraphQL threads (about 1 s per issue) stay. So does key-then-ready on mark-ready and undo (`gh pr edit` then `gh pr ready`, for replay). The repeated ls-remote and fetch in open-pr and update-branch are gone with 1.
3. **spec question** — A clean base move flips every ready PR to draft and back (issue-5:40-49). Options: undo only when a needed goal fails, or run update-branch before the undo is decided.
4. **no change** — The `pr edit` before the push is `addKey`: only the hidden marker's key, so a replay can tell its own push. The visible body is set after the push.
5. **spec question** — `rework.md` has no file or line for a review comment. Adding them would be a SPEC §8.2 addition.
6. **fixed** — A two-line gh error split the warning. GhError's message is now one line (src/adapters/gh.ts `oneLine`; test/unit/gh-error.test.ts).
7. **fixed** — update-branch's merge commit was `flaiwheel <flaiwheel@localhost>`. It now uses the owner's git user.name and user.email (src/util/git.ts `userIdentity`; test/integration/doors.test.ts).
8. **spec question** — A triaged issue stays open and assigned on GitHub. It is listed every tick, which is harmless.
9. **spec question** — Worktrees and local story branches stay after issue.closed.
10. **fixed** (with 6) — gh's `hint:` blocks are dropped from GhError messages.
11. **open** — issue-5 cost 413,505 tokens (spec 101,542; code 143,015; review 64,400; description 104,548). Writers spend about 100k each loading the user's env. There is no USD figure: `end` kills claude before its `result` event.

Not exercised: a CRLF review comment, the comment door's replay, a lost marker, real gh's not-found wording, branch protection.
