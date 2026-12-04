/** The harness interface (SPEC §10.3), shared by the scripted and claude adapters. */

export type Guarantee = "read-only";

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
  start(run: RunSpec): Promise<HarnessResult>;
  /** Whether the run's process is still there. */
  alive(run: Pick<RunSpec, "run" | "home">): boolean;
}
