---
name: flaiwheel-review
description: Reviews a committed diff against its spec, raises findings and says which earlier ones it fixed. Use when asked to review code; blocking findings must change before the PR, notes need not.
---

# Review

Without this, a review blocks on taste, misses the requirement nobody tested, and leaves fixed findings open. Judge the diff as committed, record each problem once, say what the new diff fixed.

1. **Read the ask.** The spec (or the issue), then the whole diff. On a re-review, read why the code changed (a PR comment, a finding) and check that the diff answers it. Read the code around each hunk where you work (Read and Grep, `git log`/`git show` for its history).
2. **Earlier findings first.** For each open finding, look at this diff: fixed, say this diff fixes it; still there, leave it open and don't raise it again.
3. **Each requirement** of the spec: is it implemented in the diff, and does a test show it? A requirement without code or without a test is a finding.
4. **Defects** in the changed lines: wrong behaviour, an edge case the spec names left unhandled, a test removed or weakened, a secret, a change outside the ask.
5. **Record each problem once** in your output, as blocking or as a note: one line naming the file and what is wrong.

**Blocking** means it must change before the PR: a bug, a requirement missing or untested, a failing or weakened check, a security hole, a change outside the ask. **A note** is anything else: naming, style, a nicer approach the work doesn't need. Not sure it is a bug? Name the input that breaks it; if you can't, it is a note.

Checks that already passed on this diff hold: don't run them again for evidence. Run a test only to see a behaviour for yourself; what you change where you work is thrown away.

Done when: every open finding is said fixed or knowingly left open, every requirement is checked, and each problem is recorded once, as blocking or as a note.
