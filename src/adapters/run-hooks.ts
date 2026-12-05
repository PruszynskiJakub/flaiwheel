/**
 * flaiwheel's Claude Code hooks for a claude run (SPEC §10.8), passed with `--settings` (which `--restricted` still
 * reads). Run as `bun run-hooks.ts stop|remind` with the run's env (`FLAIWHEEL_HOME`, `FLAIWHEEL_RUN`,
 * `FLAIWHEEL_SUBJECT`), the hook's JSON on stdin.
 *
 * - `stop` (the `Stop` hook): while the run has no `run.ended`, block ending the turn with a one-line reason saying
 *   how to end, at most twice per run (counted in `runs/<run>/stop-blocks`, not by `stop_hook_active`, which resets
 *   at every stop); then it lets the turn end, and a run that exits without `run.ended` is a crash as before. On its
 *   own error it allows: a run that can't end is caught as a crash anyway.
 * - `remind` (`SessionStart` after a compaction or a resume, `UserPromptSubmit` for any prompt but the brief): adds
 *   who the run is and how to read its brief again.
 *
 * `stopHook`, `stopReason`, `remindHook` and `reminderText` are pure and unit-tested.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readJournal } from "../journal/index.ts";
import { producedGoalOf, readHistory } from "../kernel/index.ts";
import { capabilityOf } from "../schema/index.ts";
import { homePaths } from "../util/fs.ts";

/** Blocks per run before the Stop hook lets the turn end. */
export const STOP_BLOCKS_MAX = 2;

export interface HookRun {
  run: string;
  capability: string;
  /** The goal the run produces. */
  goal: string;
  subject: string;
  /** The checks on the code, for a builder's reason. */
  checks: string[];
}

const OR_ELSE = "(or flaiwheel ask, then flaiwheel end waiting; or flaiwheel end stuck --note <why>)";

/** The one-line reason a block gives: how this capability ends. */
export function stopReason(capability: string, checks: readonly string[]): string {
  let how: string;
  switch (capabilityOf(capability)) {
    case "builder":
      how = ["commit", ...checks.map((c) => `flaiwheel check ${c}`)].join(", ");
      break;
    case "writer":
      how = "write spec.md";
      break;
    case "judge":
      how = "raise or resolve findings";
      break;
    case "decider":
      how = "flaiwheel outcome <outcome> --note <why>";
      break;
  }
  return `You have not ended: ${how}, then flaiwheel end ok ${OR_ELSE}.`;
}

/** The Stop hook's decision, and what it prints when it blocks. */
export function stopHook(i: HookRun & { ended: boolean; blocks: number }): { block: false } | { block: true; stdout: string } {
  if (i.ended || i.blocks >= STOP_BLOCKS_MAX) return { block: false };
  return { block: true, stdout: JSON.stringify({ decision: "block", reason: stopReason(i.capability, i.checks) }) };
}

export function reminderText(r: Pick<HookRun, "run" | "capability" | "goal" | "subject">): string {
  return `You are run ${r.run}, the ${r.capability} for goal ${r.goal} of ${r.subject}. Run flaiwheel brief to read your brief again; end once with flaiwheel end.`;
}

/** What the reminder hook prints for an event, if anything. */
export function remindHook(event: unknown, r: Pick<HookRun, "run" | "capability" | "goal" | "subject">): string | undefined {
  const e = (event ?? {}) as { hook_event_name?: unknown; source?: unknown; prompt?: unknown };
  const name = e.hook_event_name;
  if (name === "SessionStart" && e.source !== "compact" && e.source !== "resume") return undefined;
  // the first prompt is the brief itself
  if (name === "UserPromptSubmit" && (typeof e.prompt !== "string" || e.prompt.startsWith(`# Brief: ${r.run} `))) return undefined;
  if (name !== "SessionStart" && name !== "UserPromptSubmit") return undefined;
  return JSON.stringify({ hookSpecificOutput: { hookEventName: name, additionalContext: reminderText(r) } });
}

/** The run as the journal has it, read with the run's env. */
function hookRun(env: Record<string, string | undefined>): { run: HookRun; ended: boolean; dir: string } {
  const home = env.FLAIWHEEL_HOME;
  const run = env.FLAIWHEEL_RUN;
  const subject = env.FLAIWHEEL_SUBJECT;
  if (!home || !run || !subject) throw new Error("not in a flaiwheel run");
  const paths = homePaths(home);
  const h = readHistory(readJournal(paths, subject));
  const info = h.runById.get(run);
  if (!info) throw new Error(`no run ${run}`);
  const goal = h.pinned ? (producedGoalOf(info, h.pinned)?.name ?? info.goal) : info.goal;
  const checks = h.pinned ? h.pinned.goals.filter((g) => g.producer.kind === "run" && g.on.includes("code")).map((g) => g.producer.name) : [];
  return { run: { run, capability: info.capability, goal, subject, checks }, ended: info.end !== undefined, dir: paths.runDir(run) };
}

if (import.meta.main) {
  const mode = process.argv[2];
  try {
    const input = await Bun.stdin.text();
    const { run, ended, dir } = hookRun(process.env);
    if (mode === "stop") {
      const file = join(dir, "stop-blocks");
      const blocks = existsSync(file) ? Number(readFileSync(file, "utf8").trim()) || 0 : 0;
      const d = stopHook({ ...run, ended, blocks });
      if (d.block) {
        writeFileSync(file, `${blocks + 1}\n`);
        process.stdout.write(`${d.stdout}\n`);
      }
    } else if (mode === "remind") {
      const out = remindHook(JSON.parse(input || "{}"), run);
      if (out) process.stdout.write(`${out}\n`);
    }
  } catch {
    // the Stop hook allows on its own error, and a reminder that fails is only a reminder missed
  }
  process.exit(0);
}
