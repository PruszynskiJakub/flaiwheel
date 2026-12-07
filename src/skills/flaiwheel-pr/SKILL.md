---
name: flaiwheel-pr
description: Writes pr.md, the pull request body for a reviewed diff: the smallest picture of the change, the evidence per requirement, and the merge danger. Use when asked to write or rewrite a PR body.
---

# PR body

The reviewer reads the body before the diff and should judge it in a minute. Without this, a body lists files, restates the spec and grows to pages. Give the shape of the change, the proof it works, and what could go wrong when it merges, in that order, and nothing else.

1. **Read.** The spec (or `issue.md` when there is none), then the whole of `diff.patch` in your inputs. The repo folder your brief names holds the files at the diff's head, read-only. For proof: the tests in the diff, the checks that hold in `status.md` and the review that passed. Use the spec's words for things, never your own synonyms.
2. **Write from scratch.** pr.md describes the branch as it is now: the PR's body is replaced with it each time the branch is pushed. On a rewrite, start over from the current diff, not from the old pr.md.
3. **Write pr.md** in exactly this shape:

   ```markdown
   ## Summary

   <one or two sentences: what changes for whom>

   <the smallest picture that makes the point>

   ## Evidence

   - **<what the requirement says, in a few words>**: <what shows it holds>

   ## Merge danger

   **Door:** <one-way or two-way>: <why, in one line>

   **Blast radius:** <one or two words>: <who or what notices if this is wrong>
   ```

**Picture.** One, the smallest that shows the point: pseudocode of the new branch, a call tree, a shallow file tree with a comment per entry, a Mermaid diagram when several parts talk, or a `diff` block of a structure's shape (not of the code). Keep only the names a reviewer needs to place the change.

**Evidence.** One entry per requirement of the spec, in its order, at most three lines each. Name a test and what it asserts in one line; a check that passed, by name. A requirement nothing shows, or that only a person can judge: say so and how to check it. Never claim what nobody observed.

**Merge danger.** Two-way: a revert undoes it all. One-way: a revert leaves something behind (rewritten data, a published format or API others now read, deleted files). Say low risk when it is low.

No title, issue link or `Closes` line: flaiwheel adds them under the body. No preamble, no list of files touched, no restating the spec.

Done when: pr.md has the three sections, every claim traces to the diff, a test or a check, and the reviewer can judge it in a minute.

Then end as your brief's How to end says.
