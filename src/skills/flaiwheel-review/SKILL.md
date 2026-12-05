---
name: flaiwheel-review
description: Reviews a committed diff against its spec, records findings and resolves the ones it fixed. Use when asked to review or judge code; blocking findings must change before the PR, notes need not.
---

# Review

Without this, a review blocks on taste, misses the requirement nobody tested, and leaves fixed findings open. Judge the diff as committed, record each problem once, resolve what the new diff fixed.

1. **Read the ask.** The spec (or `issue.md`), then `diff.patch` in your inputs. On a re-review, `rework.md` says why the code changed (a PR comment, a finding): check that the diff answers it. The folder you are in holds the files at the diff's head, read-only: read the code around each hunk there (Read and Grep, `git log`/`git show` for its history).
2. **Earlier findings first.** For each open finding in `findings.md`, look at this diff: fixed, `flaiwheel resolve <fid>`; still there, leave it open and don't raise it again.
3. **Each requirement** of the spec: is it implemented in the diff, and does a test show it? A requirement without code or without a test is a finding.
4. **Defects** in the changed lines: wrong behaviour, an edge case the spec names left unhandled, a test removed or weakened, a secret, a change outside the ask.
5. **Record** each problem once, one line naming the file and what is wrong: `flaiwheel finding '<file>: <problem>' --blocking`, or without `--blocking` for a note.
6. **Hand off.** `flaiwheel handoff proof '<what you checked>'`.

**Blocking** means it must change before the PR: a bug, a requirement missing or untested, a failing or weakened check, a security hole, a change outside the ask. **A note** is anything else: naming, style, a nicer approach the work doesn't need. Not sure it is a bug? Name the input that breaks it; if you can't, it is a note.

The checks already ran on the committed tree: a ✓ under Where things stand holds at this diff, so don't run them again for evidence. Run a test only to see a behaviour for yourself; the folder is read-only, so a test that writes fails there.

Done when: every open finding is resolved or knowingly left open, every requirement is checked, and each problem is recorded once, as blocking or as a note.

Then end as your brief's How to end says: `flaiwheel end ok`, once, on its own.
