/** The harness interface (SPEC §10.3), shared by the scripted and claude adapters. */

export type Guarantee = "read-only";

/**
 * Whether a harness loads the run's skills by the name the brief gives (`plugin`: claude, every capability, from the
 * run's plugin folder) or loads none (`named`: scripted). The brief's line is the same in both (SPEC §10.6, D10).
 */
export type SkillMode = "plugin" | "named";

/** The skill mode of a harness (SPEC §10.3, §10.6). */
export function skillModeOf(harness: string): SkillMode {
  return harness === "claude" ? "plugin" : "named";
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
