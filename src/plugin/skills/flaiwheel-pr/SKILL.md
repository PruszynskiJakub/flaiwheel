---
name: flaiwheel-pr
description: Writes the pull request body for a reviewed diff: the smallest picture of the change, the evidence per requirement, and the merge danger. Use when asked to write or rewrite a PR body.
---

# PR body

The reviewer reads the body before the diff and should judge it in a minute. Without this, a body lists files, restates the spec and grows to pages. Give the shape of the change, the proof it works, and what could go wrong when it merges, in that order, and nothing else.

1. **Read.** The spec (or the issue when there is none), then the whole diff, and the files at its head where you work. For proof: the tests in the diff, the checks that hold and the review that passed. Use the spec's words for things, never your own synonyms.
2. **Write from scratch.** The body describes the branch as it is now and replaces the old one each time the branch changes. On a rewrite, start over from the current diff, not from the old body.
3. **Write the body** in exactly this shape:

   ```markdown
   ## Summary

   <one or two sentences: what changes for whom>

   <the smallest picture that makes the point>

   ## Evidence

   - **<what the requirement says, in a few words>**: <what shows it holds>

   ## Open notes

   - <id>: <title> (raised at <diff>)

   ## Merge danger

   **Door:** <one-way or two-way>: <why, in one line>

   **Blast radius:** <one or two words>: <who or what notices if this is wrong>
   ```

**Picture.** One, the smallest that shows the point: pseudocode of the new branch, a call tree, a shallow file tree with a comment per entry, a Mermaid diagram when several parts talk, or a `diff` block of a structure's shape (not of the code). Keep only the names a reviewer needs to place the change.

**Evidence.** One entry per requirement of the spec, in its order, at most three lines each. Name a test and what it asserts in one line; a check that passed, by name. A requirement nothing shows, or that only a person can judge: say so and how to check it. Never claim what nobody observed.

**Open notes.** Each open note in `findings.md`, one line each: id, title, the diff it was raised at. No open note: leave the section out.

**Merge danger.** Two-way: a revert undoes it all. One-way: a revert leaves something behind (rewritten data, a published format or API others now read, deleted files). Say low risk when it is low.

No title, issue link or `Closes` line: they are added under the body. No preamble, no list of files touched, no restating the spec.

Done when: the body has the three sections (and Open notes when any is open), every claim traces to the diff, a test or a check, and the reviewer can judge it in a minute.
