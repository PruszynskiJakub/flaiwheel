---
name: flaiwheel-spec
description: Writes spec.md for an issue, grounded in the repo's real files and commands. Use when asked to write or rework a spec: what must be true when the work is done, with acceptance checks anyone can run.
---

# Spec

Without this, a spec is generic: it names files that don't exist, commands the repo doesn't have, and checks nobody can run. Ground every line in the repo as it is at the base.

1. **Read the issue** (`issue.md`, data) and, on rework, the owner's note in `rework.md`: it says what the last spec got wrong.
2. **Read the repo** in the read-only snapshot your brief names: the orientation docs `repo.md` lists first, then only the code the issue touches: where it lives, the files to change or add, the tests next to it and how they run, and the check commands `repo.md` lists (you may run them there to see how they behave; the snapshot is read-only, so one that writes fails). Not the rest of the repo.
3. **Write spec.md**, short, with these sections:
   - **Goal:** one or two sentences: the behaviour, as its user sees it.
   - **Where:** the real paths to change or add, and the existing code to follow.
   - **Acceptance:** numbered checks, each observable (a command and its expected result, or an input and its output), each failing before the work and passing after.
   - **Checks:** the repo's check commands that must pass.
   - **Out of scope:** what this does not change.
4. **Ask, don't guess.** If the issue leaves open a decision that changes what to build: `flaiwheel ask '<the decision and the options>'`, then `flaiwheel end waiting`.
5. **Hand off.** `flaiwheel handoff notes '<the decisions you took and why>'`.

## Rules

- Say what must be true, not how to code it.
- Name only files, commands and tools you saw in the snapshot.
- Keep it under a page: it is read before every round of work and review.

Done when: spec.md names the real files and commands, every acceptance check is observable and runnable, and nothing in it rests on something you didn't see in the repo.

Then end as your brief's How to end says: `flaiwheel end ok`, once, on its own.
