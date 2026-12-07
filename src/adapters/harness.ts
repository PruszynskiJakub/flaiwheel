/** The harness interface (SPEC §10.3), shared by the scripted and claude adapters. */
import type { RunPaths } from "../util/fs.ts";

/**
 * What a harness is, apart from how it is built: one line per harness. src/adapters/registry.ts adds how each is
 * built. This file does no IO.
 * - `detached`: the run goes on after `start` returns and the reconciler watches it; else it runs inside the tick,
 *   which waits for it.
 */
export const HARNESS_TRAITS = [
  { name: "scripted", detached: false },
  { name: "claude", detached: true },
] as const satisfies readonly HarnessTraits[];

/** The harness names the registry has a line for. */
export type HarnessName = (typeof HARNESS_TRAITS)[number]["name"];
export const HARNESS_NAMES: readonly HarnessName[] = HARNESS_TRAITS.map((t) => t.name);

export interface HarnessTraits {
  readonly name: string;
  readonly detached: boolean;
}

/** The traits of the harness an executor definition or a `run.started` entry names; undefined for a name no line has. */
export function harnessTraits(name: string | undefined): HarnessTraits | undefined {
  return HARNESS_TRAITS.find((t) => t.name === name);
}

/** Whether the named harness runs detached; a name no line has runs inside the tick. */
export function isDetached(name: string | undefined): boolean {
  return harnessTraits(name)?.detached ?? false;
}

/** What a harness is given to start a run. */
export interface RunSpec {
  run: string;
  issue: string;
  /** The goal the run works on. */
  goal: string;
  /** The goal's `by:` name as written. */
  executor: string;
  /** The definition that runs, after aliases, `default` and fallback (SPEC §3). */
  harness: string;
  model: string | null;
  /** Where it works: the issue's worktree or a copy (SPEC §10.1). */
  workspace: "worktree" | "copy";
  cwd: string;
  /** The brief's path (`runs/<run>/brief.md`). */
  brief: string;
  env: Record<string, string>;
  paths: RunPaths;
  /** The state folder (SPEC §13). */
  state: string;
  /** The home's main checkout. */
  home: string;
  /** The pinned `limits.time`, in ms; absent: no limit. */
  timeMs?: number;
  /** One line of the agent's output, as it comes. */
  onOutput?: (line: string) => void;
}

export interface HarnessResult {
  exitCode: number | null;
  /** A detached run goes on after `start` returns; the reconciler watches it (claude). */
  detached: boolean;
  pid?: number;
  /** The harness killed the run at its time limit (synchronous harnesses only). */
  timedOut?: boolean;
}

export interface Harness {
  readonly name: string;
  /** False: launch tries the executor list's next entry (SPEC §10.3). */
  available(): boolean;
  /** Why it is not available, for the `cannot launch` line. */
  unavailableReason(): string;
  /** Its own files for the run, written before `run.started` (SPEC §12 step 4: claude's hook settings). */
  prepare?(run: RunSpec): void;
  start(run: RunSpec): Promise<HarnessResult>;
  /** Whether the run's process is still there. */
  alive(run: Pick<RunSpec, "run" | "state">): boolean;
}
