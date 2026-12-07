# Live run 7: the GitHub tracker and forge

What was verified on real GitHub. The findings and their status are in NOTES.md ("Live run 7", the readings it names, and "Spec questions").

- **Run:** 2026-12-07, flaiwheel at 732bd23, gh 2.105.0, bun 1.3.13.
- **Repo:** `PruszynskiJakub/flaiwheel-gh-sandbox` (private), cloned to `~/Projects/flaiwheel-gh-sandbox`; main seeded with a tiny bun project (`src/sum.ts`, `test/sum.test.ts`, `bun.lock`).
- **Setup:** `init --github` wrote owner PruszynskiJakub and the github tracker and forge. Check `tests: bun install --frozen-lockfile && bun test`. Executors coder, reviewer, writer and default scripted; c-writer, c-coder and c-reviewer `{ harness: claude, model: sonnet }`, used by a home policy `live-claude` (extends story, starts on labels flaiwheel, claude and sonnet; with two labels `policy check` refused it as a precedence tie with hotfix). `.flaiwheel/agents.json` and `.flaiwheel/agent/code.sh` stayed uncommitted. gh and git calls were timed through wrapper scripts (`FLAIWHEEL_GH` and PATH).
- **State:** `~/.local/state/flaiwheel/flaiwheel-gh-sandbox-5b6a49ef/`.

| Issue | Policy | Executor | PR | End |
|---|---|---|---|---|
| #1 | story | scripted | #6 | review comment → rework → resolve → merged |
| #2 | triage | scripted | none | one comment |
| #3 | unassigned | none | none | ignored |
| #4 | story | scripted | #7 | base-move conflict → draft → rework → ready → merged |
| #5 | live-claude | claude sonnet | #8 | merged, 413,505 tokens |
| #9 | story | scripted, driven by `watch`, CRLF body | #10 | merged |

## What worked

- An issue with the flaiwheel label but not assigned (#3) was never observed: not in status, no journal.
- Triage (#2) got exactly one comment on GitHub (issue-2:7-9), still one after many ticks.
- Draft PRs #6, #7, #8 and #10 opened with the hidden marker, which survived every body edit (e.g. `<!-- flaiwheel: issue=issue-4 keys=issue-4/pr/1,issue-4/ready/1,issue-4/ready/undo-1,issue-4/pr/2,issue-4/ready/2 -->`). `Closes #N.` closed each issue when its PR merged.
- After the ready approval the PR was marked ready on GitHub (issue-1:31-32).
- A review comment (a line comment on `test/multiply.test.ts:5`, issue-1:35-61) was observed as `1 open (PRRT_kwDOWKwz687A52d4)`; the PR went back to draft; code rework with the thread id in `rework.md`; ready-approved asked again at the new diff; `waiting comments for world`; resolved on GitHub: `0 open`, then ready again.
- A conversation comment on PR #6 was ignored.
- `gh pr merge 6 --merge` gave `issue.closed merged` (issue-1:65-66).
- Base-move conflict on #4 (issue-4:35-52): back to draft, update-branch `merge conflict: src/sum.ts`, rework 1 of 2, push, ready again, then merged (issue-4:55-56).
- Real claude on #5: spec, code, review (0 findings) and PR body (PR #8), merged.
- `watch --interval 10000` carried #9 (CRLF body, read as LF) to merged, and survived a simulated gh outage (`left for the next tick`).
- `world merge` refused with exit 3.
- Rate limit left at the end: core 4988/5000, graphql 4923/5000.

## Re-verify after the fix

Finding 1 (the base read per issue per tick): issues #11 and #12 opened, two ticks with the git wrapper: one `ls-remote origin refs/heads/main` per tick for both issues and no network fetch; ticks 5 s and 2 s. Both issues then closed on GitHub.

## Links

- Issues: [#1](https://github.com/PruszynskiJakub/flaiwheel-gh-sandbox/issues/1), [#2](https://github.com/PruszynskiJakub/flaiwheel-gh-sandbox/issues/2), [#3](https://github.com/PruszynskiJakub/flaiwheel-gh-sandbox/issues/3), [#4](https://github.com/PruszynskiJakub/flaiwheel-gh-sandbox/issues/4), [#5](https://github.com/PruszynskiJakub/flaiwheel-gh-sandbox/issues/5), [#9](https://github.com/PruszynskiJakub/flaiwheel-gh-sandbox/issues/9)
- PRs: [#6](https://github.com/PruszynskiJakub/flaiwheel-gh-sandbox/pull/6), [#7](https://github.com/PruszynskiJakub/flaiwheel-gh-sandbox/pull/7), [#8](https://github.com/PruszynskiJakub/flaiwheel-gh-sandbox/pull/8), [#10](https://github.com/PruszynskiJakub/flaiwheel-gh-sandbox/pull/10)
- Raw logs (session scratchpad, may be cleared): `live7.log`, `watch.log`, `gh-calls.log`, `git-calls.log`.
