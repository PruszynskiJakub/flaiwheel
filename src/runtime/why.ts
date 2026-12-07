/**
 * `flaiwheel why <goal>` (SPEC §11, GOLDENS 2): read-only. The goal's state and, when it isn't holding, what it
 * waits for, as a tree: each goal it needs (then each it is `on:`, then people-last goals) that doesn't hold,
 * descending into the blocked ones, every goal shown once. The last line says who makes the goal and what the
 * calling run's part is. Nothing is written.
 */
import { goalStates, readHistory, type GoalState, type History } from "../kernel/index.ts";
import type { Entry, FlatGoal, FlatGraph } from "../schema/index.ts";
import { checksOnCode } from "../adapters/run-hooks.ts";
import { deliveredOf, DOORS } from "../vocab/index.ts";
import type { IssueContext } from "./context.ts";
import type { Runtime } from "./repo.ts";
import { goalDetail } from "./status.ts";

export type WhyResult = { ok: true; lines: string[] } | { ok: false; error: string };

/** The calling run's part, as its goal's delivered modules say it. `checks` are the checks the policy runs on code. */
export function yourPart(goal: FlatGoal | undefined, checks: string[]): string {
  const mod = goal ? deliveredOf(goal)[0] : undefined;
  return goal && mod ? mod.yourPart(goal, checks) : "`flaiwheel end ok`";
}

/** Who makes the goal; ` once these hold` only when blockers are listed above it. */
function makerSentence(g: FlatGoal, rt: Runtime, blocked: boolean): string {
  const when = blocked ? " once these hold" : "";
  switch (g.keyword) {
    case "door":
      return `${g.name} is a door: flaiwheel ${DOORS[g.target]?.verb ?? "crosses it"}${when}.`;
    case "check":
      return `${g.name} is a check: flaiwheel runs \`${rt.config.checks[g.target] ?? g.target}\` on the committed tree${when}.`;
    case "approve":
      return `${g.name} is the owner's approval: flaiwheel asks${when}.`;
    case "observe":
      return `${g.name} is watched in the world (${g.target})${when}.`;
    case "by":
      return `${g.name} is ${g.target}'s goal: flaiwheel plans a run${when}.`;
  }
}

function stateText(rt: Runtime, entries: readonly Entry[], h: History, graph: FlatGraph, s: GoalState, run: string, issue: string): string {
  if (s.state === "producing" && s.producing?.kind === "run") {
    const r = s.producing.run;
    return r.run === run ? `producing (your run, ${run})` : `producing (${r.executor ?? s.goal.target} ${r.run} ${r.started ? "running" : "planned"})`;
  }
  if (s.state === "blocked" || s.state === "off") return s.state;
  if (s.state === "due") return `due${s.dueReason ? ` (${s.dueReason})` : ""}`;
  // the row without its state glyph: the state is named in words before it
  return `${s.state} · ${goalDetail(rt, issue, entries, h, graph, s).replace(/^\S+ /, "")}`;
}

/** The ordered blockers of a blocked goal, each with how it relates: `needs`, `on`, `after` (people last). */
function blockers(s: GoalState): { rel: string; name: string }[] {
  const out: { rel: string; name: string }[] = [];
  const seen = new Set<string>();
  const add = (rel: string, name: string) => {
    if (seen.has(name)) return;
    seen.add(name);
    out.push({ rel, name });
  };
  for (const n of s.goal.needs) if (s.blockedBy.includes(n)) add("needs", n);
  for (const n of s.goal.on) if (s.blockedBy.includes(n)) add("on", n);
  for (const n of s.blockedBy) add("after", n);
  return out;
}

export function explainWhy(rt: Runtime, ctx: IssueContext, run: string, goal: string): WhyResult {
  const entries = ctx.journal.entries;
  const h = readHistory(entries);
  const graph = h.pinned;
  if (!graph) return { ok: false, error: `no issue ${ctx.issue}` };
  const target = graph.goals.find((g) => g.name === goal);
  if (!target) return { ok: false, error: `no goal ${goal} in ${ctx.issue} (goals: ${graph.goals.map((g) => g.name).join(", ")})` };
  const states = goalStates(entries, graph);
  const lines: string[] = [];
  const shown = new Set<string>([goal]);
  const text = (s: GoalState) => stateText(rt, entries, h, graph, s, run, ctx.issue);

  const walk = (s: GoalState, depth: number): void => {
    for (const b of blockers(s)) {
      if (shown.has(b.name)) continue;
      shown.add(b.name);
      const bs = states.get(b.name);
      const indent = "  ".repeat(depth);
      if (!bs) {
        // `base`, or a version with no id yet
        lines.push(`${indent}${b.rel} ${b.name}: not observed yet`);
        continue;
      }
      lines.push(`${indent}${b.rel} ${b.name}: ${text(bs)}`);
      if (bs.state === "blocked") walk(bs, depth + 1);
    }
  };

  const s = states.get(goal)!;
  lines.push(`${goal}: ${text(s)}`);
  if (s.state === "blocked") walk(s, 1);
  if (h.closed) lines.push(`${ctx.issue} is closed (${h.closed.data.reason}).`);
  else if (s.state !== "holds" && s.state !== "off") {
    const info = h.runById.get(run);
    const checks = checksOnCode(graph);
    const part = info ? ` Your part: ${yourPart(graph.goals.find((g) => g.name === info.goal), checks)}.` : "";
    lines.push(`${makerSentence(target, rt, lines.length > 1)}${part}`);
  }
  return { ok: true, lines };
}
