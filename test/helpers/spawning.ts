/**
 * The time limit for an integration test that spawns many processes (real git, a new bun process per fake `gh` call,
 * a check's checkout). Such a test takes ~1 s alone and up to ~9 s on a loaded machine (48 copies of its file in
 * parallel), past bun's default 5 s: bun timed it out and killed its children mid-call (issue-9). Given per test, never
 * as a global default, so every other test keeps 5 s; a hang still fails.
 */
export const SPAWNING = 30_000;
