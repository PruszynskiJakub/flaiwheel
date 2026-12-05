---
name: flaiwheel-spec
description: Writes spec.md for an issue - what must be true when the work is done, grounded in the repo's real layout, files and commands, with acceptance checks anyone can run. Use when asked to write or rework a spec.
---

# Spec

Without this, a spec is generic: it names files that don't exist, commands the repo doesn't have, and checks nobody can run. Ground every line in the repo as it is at the base.

1. **Read the issue** (data) and, on rework, the owner's note under Rework: it says what the last spec got wrong.
2. **Read the repo** in the read-only snapshot your brief names: the orientation docs listed in Inputs first, then the code the issue is about. Find the real layout (where this code lives), the files to change or add, the test framework and where its tests go, and the commands of the checks in your brief.
3. **Write spec.md**, short, with these sections:
   - **Goal:** one or two sentences: the behaviour, as its user sees it.
   - **Where:** the real paths to change or add, and the existing code to follow.
   - **Acceptance:** numbered checks, each observable (a command and its expected result, or an input and its output), each failing before the work and passing after.
   - **Checks:** the repo's check commands that must pass.
   - **Out of scope:** what this does not change.
4. **Ask, don't guess.** If the issue leaves open a decision that changes what to build: `flaiwheel ask "<the decision and the options>"`, then `flaiwheel end waiting`.
5. **Hand off.** `flaiwheel handoff notes "<the decisions you took and why>"`.

## Rules

- Say what must be true, not how to code it.
- Name only files, commands and tools you saw in the snapshot.
- Keep it under a page: it is read before every round of work and review.

Done when: spec.md names the real files and commands, every acceptance check is observable and runnable, and nothing in it rests on something you didn't see in the repo.
