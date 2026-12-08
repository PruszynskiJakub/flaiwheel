/**
 * The time limit for an integration test file that spawns git or gh (real git, a new bun process per fake `gh` call,
 * a check's checkout). Such a test takes ~1 s alone and up to ~9 s on a loaded machine (48 copies of its file in
 * parallel), past bun's default 5 s: bun timed it out and killed its children mid-call (issue-9). Each such file
 * calls `setDefaultTimeout(SPAWNING)` at its top, which in bun holds for that file only, its hooks included; unit
 * tests and every other file keep 5 s, and a hang still fails.
 */
export const SPAWNING = 30_000;
