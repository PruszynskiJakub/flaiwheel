---
name: flaiwheel-build
description: Builds what a spec or issue asks for, test-first, then commits it and runs the checks. Use when asked to implement, build or rework code against a spec, a failed check, review findings or PR comments.
---

# Build

Without this, code lands before a test that saw it fail, rework gets patched blind, and the diff carries more than was asked. Make each required behaviour true, each proven by a test that failed first.

1. **Read.** On rework, each cause in full first (the check's log tail, the findings, the owner's note, the PR comments). Then the spec (or the issue, when there is none). Run the repo's tests once for a baseline. Then read only the code the work touches, as you reach it (Read and Grep, or `git log`/`git show` for its history).
2. **Rework first.** Turn each failure into a test that fails for the same reason before you change code: for a failed check, reproduce it and read its whole log; for a finding or a comment, write the test that exposes it. A point no test can show (a name, a doc) is fixed directly, the suite staying green.
3. **Test-first.** One behaviour at a time: write its test, run it and see it fail, write the least code that passes, run the suite. A docs-only change or a pure refactor needs no new test, only a green suite.
4. **Review your diff** against the base (`git diff`, `git status`) as a reviewer will: every requirement met, nothing beyond it, no debug output, no stray files.
5. **Commit and check.** Commit with a message that says what and why, then run each check the work must pass on the committed head. A check fails: back to step 2.
6. **Say what you proved:** each test that went red first, the checks that passed, and what is easy to miss or not proven yet.

## Rules

- Stay inside the spec and the rework points. Note anything else you spot instead of changing it.
- If the spec is ambiguous or contradicts the code, ask rather than guess.
- Write files only inside your checkout.

Done when: each required behaviour has a passing test that would fail without the change, the work is committed, every check passed on the committed head, and the diff holds nothing unrelated.
