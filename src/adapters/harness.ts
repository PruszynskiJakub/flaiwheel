/** The harness interface (SPEC §10.3), shared by the scripted and claude adapters. */

import { capabilityOf } from "../schema/index.ts";

export type Guarantee = "read-only";

/**
 * Whether a harness mode loads skills from the run's folder (`installed`: the brief adds a Skill-tool hint) or the
 * run reads each by the path the brief names (`referenced`). No mode inlines a skill (SPEC §10.6, D8).
 */
export type SkillMode = "installed" | "referenced";

/**
 * The skill mode of a harness for a capability (SPEC §10.3, §10.6): only a claude builder, which runs without
 * `--restricted`, loads project skills; `--restricted` runs (writer, judge, decider) and the scripted harness read them by path.
 */
export function skillModeOf(harness: string, capability: string): SkillMode {
  return harness === "claude" && capabilityOf(capability) === "builder" ? "installed" : "referenced";
}

export interface RunSpec {
  run: string;
  subject: string;
  /** The capability ref the run was planned with (`builder`, `judge/security`). */
  capability: string;
  cwd: string;
  env: Record<string, string>;
  home: string;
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
  /** Whether this mode loads skills from the run's folder (SPEC §10.3). */
  skills(run: Pick<RunSpec, "capability">): SkillMode;
  start(run: RunSpec): Promise<HarnessResult>;
  /** Whether the run's process is still there. */
  alive(run: Pick<RunSpec, "run" | "home">): boolean;
}
