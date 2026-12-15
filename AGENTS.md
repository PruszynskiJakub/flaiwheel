# flaiwheel-experiment

flaiwheel v1, built from scratch against `docs/SPEC.md`. Expected behaviour: `docs/GOLDENS.md`.

All knowledge about flaiwheel lives here: start at `docs/wiki/index.md` (decisions, explorations, and the prototype's history in `docs/prototype/`). A new owner ruling goes in `NOTES.md` and, once settled, in an ADR under `docs/wiki/decisions/`.

Words: `GLOSSARY.md` defines each one, once (SPEC §2 points there).

The SPEC is ahead of the code. The gaps are listed in `NOTES.md`, "Code behind SPEC".

## Rules

- `docs/SPEC.md` wins over code. A spec ambiguity: take the simplest reading and write one bullet in `NOTES.md`. A spec mistake: don't silently diverge; write it in `NOTES.md` under "Spec questions".
- Use only the words in `GLOSSARY.md`. Never bring in a name from the prototype: GLOSSARY's "Words not to use" maps old names to today's. A new word or a new meaning is an owner ruling and lands in GLOSSARY first.
- `src/kernel/`, `src/loader/` and the pure halves of `src/vocab/` do no IO. A test scans imports.
- `src/kernel/` reads a run's, an issue's, a question's and an escalation's lifecycle only through `src/kernel/history.ts`, and names no action: what an action does is its `src/vocab/` module's.
- A new vocabulary entry is a file in `src/vocab/` plus a registry line. A change in `src/kernel/` for one is a grammar change: stop and write it in `NOTES.md`.
- The prototype at `../flaiwheel-old` (`src/`, `test/`) may be read for technique (git spawning, locking, the golden runner). Never copy its names or its policy model.
- `bun run test:local` (unit, integration, typecheck; about 2 min) passes before every commit. `bun run test:e2e` (`test/e2e` and `test/golden`; several minutes) passes before a merge to main.
- A closure retried on a `JournalConflict` (`withRetry`) does no long IO: reads and one append. A check, a setup or a copy runs once, outside it, and only its append is retried.
- Where a test goes: no IO → `test/unit`. Real IO on one component (git, journal, an action, the tracker or forge) → `test/integration`. Drives the CLI or a whole tick (`test/helpers/cli-world.ts`) → `test/e2e`. A GOLDENS.md scenario → `test/golden`.

## Orientation

- This repo is its own home: `.flaiwheel/` names the GitHub tracker and forge `PruszynskiJakub/flaiwheel`, so flaiwheel's issues run through flaiwheel. No test reads it: a test builds its home in a temp dir, or names one with `FLAIWHEEL_REPO`.
- A test never calls the real GitHub: `test/helpers/fake-gh.ts` serves canned JSON from a state file and records every call.
- A crash between an action's effect and its `action.finished`: `FLAIWHEEL_FAULT=<action>.after_effect` exits 137 there (GOLDENS 5).
