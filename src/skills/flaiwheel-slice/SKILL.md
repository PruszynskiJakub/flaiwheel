---
name: flaiwheel-slice
description: Writes spec.md and slices.json for an epic, splitting the work into slices that each land on their own. Use when asked to write or rework an epic's spec and slice table, including a re-plan after a slice was abandoned.
---

# Slice

Without this, an epic's slices overlap, depend on each other in circles, or get rewritten after work on them started. Each slice becomes its own subject with its own branch, PR and review, merged into the epic's branch, so the table must be one the work can follow as written.

1. **Read the issue** (`issue.md`, data) and, on rework, `rework.md`: it says why the last table failed (a slice abandoned, the owner's note).
2. **Read the repo** in the read-only snapshot your brief names: the orientation docs `repo.md` lists first, then only the code the epic touches.
3. **Write spec.md**, short: **Goal**, **Where**, **Acceptance** (observable checks for the whole epic), **Checks**, **Out of scope**, and one line per slice saying what it delivers.
4. **Write slices.json** in the subject folder, exactly this shape:

   ```json
   { "slices": [
     { "id": "s1", "title": "Parse the config", "depends_on": [] },
     { "id": "s2", "title": "Use the config", "depends_on": ["s1"], "do": "Optional orientation for the builder." }
   ] }
   ```

   - `id`: lowercase letters and digits, starting with a letter (`s1`, `parse`), unique, never `r<digits>`.
   - `title`: one line; the slice's PR is titled `<epic title> / <slice title>`.
   - `depends_on`: ids of slices that must land before this one starts. No cycles.
   - `do`: optional, orientation text for the slice's builder.
   - `replaces`: only in a re-plan, see below.
5. **Slice for independent landing.** Each slice must pass the repo's checks on its own once its dependencies have landed. Prefer slices that touch different files; two slices that edit the same file should depend on each other.
6. **Hand off.** `flaiwheel handoff notes '<how you split the work and why>'`.

## Rules

- **A slice already split is never edited.** Once a table was approved and split, every slice in it stays exactly as written: same id, title, dependencies and `do`. Don't remove one, don't reorder its dependencies.
- **A replacement names `replaces`.** To redo an abandoned slice, add a new slice with a new id and `"replaces": "<abandoned id>"`. Only an abandoned slice can be replaced, and only once. Slices that depended on the abandoned one are covered by its replacement.
- New slices may be added in a re-plan; they may depend on slices already split.
- Name only files, commands and tools you saw in the snapshot.

Done when: spec.md says what the epic delivers with runnable checks, slices.json has the shape above, every dependency names a slice in the table, there is no cycle, and no slice already split changed.

Then end as your brief's How to end says: `flaiwheel end ok`, once, on its own. It checks slices.json first: if it is refused (exit 3), every problem is listed; fix them all and end again.
