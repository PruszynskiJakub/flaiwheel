/**
 * flaiwheel's Claude Code hooks for a claude run (SPEC §10.6), passed with `--settings`. Run as
 * `bun run-hooks.ts stop|remind` with the run's env (`FLAIWHEEL_STATE`, `FLAIWHEEL_RUN`, `FLAIWHEEL_ISSUE`), the
 * hook's JSON on stdin.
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
import { readJournal } from "../journal/index.ts";
import { readHistory } from "../kernel/index.ts";
import type { FlatGoal, FlatGraph } from "../schema/index.ts";
import { deliveredOf } from "../vocab/index.ts";
import { statePaths } from "../util/fs.ts";

/** Blocks per run before the Stop hook lets the turn end. */
export const STOP_BLOCKS_MAX = 2;

export interface HookRun {
  run: string;
  /** The goal the run works on. */
  goal: string;
  issue: string;
  /** The one-line reason a block gives. */
  reason: string;
}

/** The other ways to end, as SPEC §10.6's reason has them. */
const OR_ELSE = "(or ask / end stuck --note)";

/** The checks a graph runs on code, for a `commits: true` goal's reason. */
export function checksOnCode(graph: FlatGraph): string[] {
  const code = new Set(graph.goals.filter((g) => g.keyword === "by" && g.delivers?.commits).map((g) => g.name));
  return graph.goals.filter((g) => g.keyword === "check" && g.on.some((t) => code.has(t))).map((g) => g.target);
}

/** The one-line reason a block gives: how this goal ends, as its delivered modules say it. */
export function stopReason(goal: FlatGoal, checks: readonly string[]): string {
  const first = deliveredOf(goal)[0];
  const how = first ? first.yourPart(goal, checks) : "`flaiwheel end ok`";
  return `You have not ended: ${how} ${OR_ELSE}.`;
}

/** The Stop hook's decision, and what it prints when it blocks. */
export function stopHook(i: HookRun & { ended: boolean; blocks: number }): { block: false } | { block: true; stdout: string } {
  if (i.ended || i.blocks >= STOP_BLOCKS_MAX) return { block: false };
  return { block: true, stdout: JSON.stringify({ decision: "block", reason: i.reason }) };
}

export function reminderText(r: Pick<HookRun, "run" | "goal" | "issue">): string {
  return `You are run ${r.run}, for goal ${r.goal} of ${r.issue}. Run flaiwheel brief to read your brief again; end once with flaiwheel end.`;
}

/** What the reminder hook prints for an event, if anything. */
export function remindHook(event: unknown, r: Pick<HookRun, "run" | "goal" | "issue">): string | undefined {
  const e = (event ?? {}) as { hook_event_name?: unknown; source?: unknown; prompt?: unknown };
  const name = e.hook_event_name;
  if (name === "SessionStart" && e.source !== "compact" && e.source !== "resume") return undefined;
  // the first prompt is the brief itself
  if (name === "UserPromptSubmit" && (typeof e.prompt !== "string" || e.prompt.startsWith(`# Brief: ${r.run} `))) return undefined;
  if (name !== "SessionStart" && name !== "UserPromptSubmit") return undefined;
  return JSON.stringify({ hookSpecificOutput: { hookEventName: name, additionalContext: reminderText(r) } });
}

/** The run as the journal has it, read with the run's env. */
function hookRun(env: Record<string, string | undefined>): { run: HookRun; ended: boolean; stopBlocks: string } {
  const state = env.FLAIWHEEL_STATE;
  const run = env.FLAIWHEEL_RUN;
  const issue = env.FLAIWHEEL_ISSUE;
  if (!state || !run || !issue) throw new Error("not in a flaiwheel run");
  const paths = statePaths(state);
  const h = readHistory(readJournal(paths, issue));
  const info = h.runById.get(run);
  if (!info) throw new Error(`no run ${run}`);
  const goal = h.pinned?.goals.find((g) => g.name === info.goal);
  const reason = goal && h.pinned ? stopReason(goal, checksOnCode(h.pinned)) : `You have not ended: \`flaiwheel end ok\` ${OR_ELSE}.`;
  return { run: { run, goal: info.goal, issue, reason }, ended: info.end !== undefined, stopBlocks: paths.run(run).stopBlocks };
}

if (import.meta.main) {
  const mode = process.argv[2];
  try {
    const input = await Bun.stdin.text();
    const { run, ended, stopBlocks: file } = hookRun(process.env);
    if (mode === "stop") {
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
