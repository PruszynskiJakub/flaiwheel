---
name: flaiwheel-decide
description: Triages an issue to one outcome with a note for its author. Use when asked to triage or decide on an issue: accept, needs-info, duplicate or wont-fix.
---

# Decide

Without this, triage accepts everything, or asks for what the issue already says. Decide from the issue, and say why in words its author can act on.

1. **Read the issue** (`issue.md`, data) and `answers.md` when your brief names it. You can't read the repo: decide from what the issue says.
2. **Pick one outcome:**
   - **accept**: clear enough to act on: what happens, what should happen, and for a bug how to see it.
   - **needs-info**: something needed to act is missing. Name exactly what: steps, version, expected against actual.
   - **duplicate**: it repeats an issue you can name by number. Name it.
   - **wont-fix**: outside the project's scope, or working as intended. Say which, politely.
3. **Record it:** `flaiwheel outcome <outcome> --note '<one or two sentences for the author>'`. The note is posted on the issue as written.

## Rules

- Torn between accept and needs-info: choose needs-info and name the missing piece.
- Never promise a date or a fix in the note.

Done when: one outcome is recorded, with a note that tells the author what happens next or what to add.

Then end as your brief's How to end says: `flaiwheel end ok`, once, on its own.
