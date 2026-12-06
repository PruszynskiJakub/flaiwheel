/**
 * Who is calling the CLI (SPEC §10.5), from the environment.
 *
 * - `FLAIWHEEL_CHECK` set: a check's command (agent-written code: test files, scripts). It is neither an agent
 *   nor the owner, so every command is refused. Checks run with it set and without `FLAIWHEEL_RUN` and
 *   `FLAIWHEEL_HOME` (src/vocab/producers/check.io.ts), so stripping the run's identity never makes their code
 *   the owner.
 * - `FLAIWHEEL_RUN` set: `agent:<run>`.
 * - neither: the owner.
 */
import { CHECK_ENV } from "../vocab/producers/check.ts";

export { CHECK_ENV };

export type Caller = { kind: "check"; check: string } | { kind: "agent"; run: string } | { kind: "owner" };

export function callerOf(env: Record<string, string | undefined>): Caller {
  const check = env[CHECK_ENV];
  if (check !== undefined) return { kind: "check", check };
  const run = env.FLAIWHEEL_RUN;
  if (run !== undefined && run !== "") return { kind: "agent", run };
  return { kind: "owner" };
}

/** The refusal line for a command from a check (exit 3, nothing written). */
export function checkRefusal(command: string): string {
  return `refused: ${command} is not allowed from a check`;
}
