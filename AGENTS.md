# flaiwheel-experiment

flaiwheel v1: a Bun/TypeScript CLI that carries a tracker issue through a policy to a merged pull request. What it does is pinned by its tests and the scenarios in `test/golden/scenarios/` (on paper in `docs/GOLDENS.md`); why, by the decisions in `docs/wiki/decisions/`.

All knowledge about flaiwheel lives here: start at `docs/wiki/index.md` (decisions, explorations, and the prototype's history in `docs/prototype/`). A new owner ruling goes in `NOTES.md` and, once settled, in an ADR under `docs/wiki/decisions/`.

Words: `GLOSSARY.md` defines each one, once. Open questions and what is not yet confirmed live: `NOTES.md`.

## Rules

- A change of behaviour changes a test or a scenario first, and needs an owner ruling when it goes against a decision. Where a ruling leaves a detail open: take the simplest reading, and write it in `docs/wiki/decisions/readings.md`. A ruling that looks wrong: don't silently diverge; write it in `NOTES.md` under "Questions".
- Code describes itself through its names. No comment restates what the code does, and none cites a SPEC section (SPEC is retired: `docs/wiki/decisions/docs-layout.md`).
- Use only the words in `GLOSSARY.md`. Never bring in a name from the prototype: GLOSSARY's "Words not to use" maps old names to today's. A new word or a new meaning is an owner ruling and lands in GLOSSARY first.
- `src/kernel/`, `src/loader/` and the pure halves of `src/vocab/` do no IO. A test scans imports.
- `src/kernel/` reads a run's, an issue's, a question's and an escalation's lifecycle only through `src/kernel/history.ts`, and names no action: what an action does is its `src/vocab/` module's.
- A new vocabulary entry is a file in `src/vocab/` plus a registry line. A change in `src/kernel/` for one is a grammar change: stop and write it in `NOTES.md`.
- The prototype at `../flaiwheel-old` (`src/`, `test/`) may be read for technique (git spawning, locking, the golden runner). Never copy its names or its policy model.
- `bun run test:local` (unit, integration, typecheck; about 2 min) passes before every commit. `bun run test:e2e` (`test/e2e` and `test/golden`; several minutes) passes before a merge to main.
- A closure retried on a `JournalConflict` (`withRetry`) does no long IO: reads and one append. A check, a setup or a copy runs once, outside it, and only its append is retried.
- A `test/integration` file that spawns git or gh calls `setDefaultTimeout(SPAWNING)` at its top: under load they take seconds.
- Where a test goes: no IO → `test/unit`. Real IO on one component (git, journal, an action, the tracker or forge) → `test/integration`. Drives the CLI or a whole tick (`test/helpers/cli-world.ts`) → `test/e2e`. A GOLDENS.md scenario → `test/golden`.

## Orientation

- `src/`: `cli.ts`; `schema/` (zod: entries, repo.yaml, policy files); `journal/`; `loader/` (files → a flat goal graph); `kernel/` (`step`, pure); `vocab/` (one file per start, action, wait and delivered file, each with a registry line); `runtime/` (the tick, workspaces, the brief, owner and agent commands); `adapters/` (tracker, forge, remote and harness kinds, each a file and a registry line: `repo.yaml` accepts exactly the registry's kinds); `util/`; `policies/builtin/`; `plugin/` (flaiwheel's Claude Code plugin, data). Bun ≥ 1.3, strict TypeScript, ESM; one dependency, `zod`.
- The release: `docs/wiki/release.md`.

- This repo is its own home: `.flaiwheel/` names the GitHub tracker and forge `PruszynskiJakub/flaiwheel`, so flaiwheel's issues run through flaiwheel. No test reads it: a test builds its home in a temp dir, or names one with `FLAIWHEEL_REPO`.
- A test never calls the real GitHub: `test/helpers/fake-gh.ts` serves canned JSON from a state file and records every call.
- A crash between an action's effect and its `action.finished`: `FLAIWHEEL_FAULT=<action>.after_effect` exits 137 there (GOLDENS 5).
