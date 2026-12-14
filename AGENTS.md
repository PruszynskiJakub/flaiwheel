# flaiwheel-experiment

flaiwheel v1, built from scratch against `docs/SPEC.md`. Expected behaviour: `docs/GOLDENS.md`.

All knowledge about flaiwheel lives here: start at `docs/wiki/index.md` (decisions, explorations, and the prototype's history in `docs/prototype/`). A new owner ruling goes in `NOTES.md` and, once settled, in an ADR under `docs/wiki/decisions/`.

Words: `docs/GLOSSARY.md` explains them in plain language; SPEC §2 is exact.

The SPEC is ahead of the code. The gaps are listed in `NOTES.md`, "Code behind SPEC".

## Rules

- `docs/SPEC.md` wins over code. A spec ambiguity: take the simplest reading and write one bullet in `NOTES.md`. A spec mistake: don't silently diverge; write it in `NOTES.md` under "Spec questions".
- Use only the words in SPEC §2 (GLOSSARY explains them). Never bring in a name from the prototype.
- `src/kernel/`, `src/loader/` and the pure halves of `src/vocab/` do no IO. A test scans imports.
- A new vocabulary entry is a file in `src/vocab/` plus a registry line. A change in `src/kernel/` for one is a grammar change: stop and write it in `NOTES.md`.
- The prototype at `../flaiwheel-old` (`src/`, `test/`) may be read for technique (git spawning, locking, the golden runner). Never copy its names or its policy model.
- `bun run test:local` (unit, integration, typecheck; about 2 min) passes before every commit. `bun run test:e2e` (`test/e2e` and `test/golden`; several minutes) passes before a merge to main.
- Where a test goes: no IO → `test/unit`. Real IO on one component (git, journal, an action, the tracker or forge) → `test/integration`. Drives the CLI or a whole tick (`test/helpers/cli-world.ts`) → `test/e2e`. A GOLDENS.md scenario → `test/golden`.
