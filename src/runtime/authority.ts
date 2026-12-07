/**
 * Who is calling the CLI and what it may run (SPEC §10.4), from the entry point, never from arguments.
 *
 * - `FLAIWHEEL_CHECK` set: a check's command (agent-written code: test files, scripts). It is neither an agent
 *   nor the owner, so every command is refused. Checks run with it set and without `FLAIWHEEL_RUN` and
 *   `FLAIWHEEL_STATE` (src/vocab/check.io.ts), so stripping the run's identity never makes their code the owner.
 * - `FLAIWHEEL_RUN` set: `agent:<run>`, which gets agent commands only.
 * - neither: the owner, which gets owner commands only, and none from inside a live run's or check's process tree
 *   (`inRun`, src/runtime/confine.ts), whatever that process did to its env.
 *
 * A refusal is exit 3 and writes nothing. These guards are against mistakes, not a security boundary (§10.4).
 */
import { CHECK_ENV } from "../vocab/check.ts";

export { CHECK_ENV };

export type Caller = { kind: "check"; check: string } | { kind: "agent"; run: string } | { kind: "owner" };

/** The owner's commands (SPEC §11), `world` included (tests and the local forge). `status` is both kinds'. */
export const OWNER_COMMANDS = ["init", "tick", "watch", "status", "journal", "approve", "reject", "answer", "policy", "world"] as const;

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

export type Verdict = { ok: true } | { ok: false; code: 2 | 3; line: string };

/**
 * Whether `caller` may run `command` (SPEC §10.4). `agentCommands` are the agent's (src/runtime/agent.ts);
 * `inRun` says whether an owner caller is inside a live run's or check's process tree; it is asked only for an owner
 * command from the owner. Code 2 is a usage error (an unknown command from the owner), code 3 a refusal.
 */
export function authorize(command: string, caller: Caller, agentCommands: readonly string[], inRun: () => boolean): Verdict {
  if (caller.kind === "check") return { ok: false, code: 3, line: checkRefusal(command) };
  const isAgent = agentCommands.includes(command);
  const isOwner = (OWNER_COMMANDS as readonly string[]).includes(command);
  if (caller.kind === "agent") {
    if (isAgent) return { ok: true };
    return { ok: false, code: 3, line: `refused: ${command} is ${isOwner ? "an owner command" : "not an agent command"}` };
  }
  if (!isAgent && !isOwner) return { ok: false, code: 2, line: `unknown command: ${command}` };
  if (!isOwner) return { ok: false, code: 3, line: `refused: ${command} is an agent command` };
  if (inRun()) return { ok: false, code: 3, line: `refused: ${command} is an owner command` };
  return { ok: true };
}
