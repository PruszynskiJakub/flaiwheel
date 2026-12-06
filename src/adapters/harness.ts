/** The harness interface (SPEC §10.3), shared by the scripted and claude adapters. */

import type { ToolPolicy } from "../vocab/types.ts";

export type Guarantee = "read-only";

/**
 * Whether a harness loads the run's skills by the name the brief gives (`plugin`: claude, every capability, from the
 * run's plugin folder) or loads none (`named`: scripted). The brief's line is the same in both (SPEC §10.6, D10).
 */
export type SkillMode = "plugin" | "named";

/**
 * What a harness is, apart from how it is built: one line per harness. crew.yaml accepts exactly these names
 * (`HARNESSES` in src/schema/files.ts derives from them); src/adapters/registry.ts adds how each is built. This
 * file does no IO: the schema imports it.
 * - `detached`: the run goes on after `start` returns and the reconciler watches it; else it runs inside the tick,
 *   which waits for it.
 * - `skills`: the harness's skill mode (SPEC §10.3, §10.6).
 */
export const HARNESS_TRAITS = [
  { name: "scripted", detached: false, skills: "named" },
  { name: "claude", detached: true, skills: "plugin" },
] as const satisfies readonly HarnessTraits[];

export interface HarnessTraits {
  readonly name: string;
  readonly detached: boolean;
  readonly skills: SkillMode;
}

/** The traits of the harness a crew line or a `run.started` entry names; undefined for a name no line has. */
export function harnessTraits(name: string | undefined): HarnessTraits | undefined {
  return HARNESS_TRAITS.find((t) => t.name === name);
}

/** Whether the named harness runs detached; a name no line has runs inside the tick. */
export function isDetached(name: string | undefined): boolean {
  return harnessTraits(name)?.detached ?? false;
}

/** The skill mode of a harness (SPEC §10.3, §10.6); a name no line has loads none. */
export function skillModeOf(harness: string): SkillMode {
  return harnessTraits(harness)?.skills ?? "named";
}

export interface RunSpec {
  run: string;
  subject: string;
  /** The capability ref the run was planned with (`builder`, `judge/security`). */
  capability: string;
  cwd: string;
  env: Record<string, string>;
  home: string;
  /** The repo's check commands (`repo.yaml` `checks`), for a tool policy that allows them (SPEC §10.3). */
  checks?: string[];
  /** The tool policy of the run's goal (experiment: grants changed by `with: { may }`); absent: its capability's. */
  toolPolicy?: ToolPolicy;
  /** The pinned `limits.time`; absent: no limit. */
  timeoutMs?: number;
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
  readonly guarantees: ReadonlySet<Guarantee>;
  /** Whether this harness loads the run's skills by name (SPEC §10.3). */
  skills(run: Pick<RunSpec, "capability">): SkillMode;
  start(run: RunSpec): Promise<HarnessResult>;
  /** Whether the run's process is still there. */
  alive(run: Pick<RunSpec, "run" | "home">): boolean;
}
