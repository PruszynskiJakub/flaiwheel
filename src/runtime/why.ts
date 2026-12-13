/**
 * `flaiwheel why <goal>` (SPEC §11, GOLDENS 2): read-only. The goal's state and, when it isn't holding, what it
 * waits for, as a tree: each goal it requires (then people-last goals) that doesn't hold,
 * descending into the blocked ones, every goal shown once. The last line says who makes the goal and what the
 * calling run's part is. Nothing is written.
 */
import { dueText, goalStates, readHistory, versionKeyText, type GoalState, type History } from "../kernel/index.ts";
import type { Entry, FlatGoal, FlatGraph } from "../schema/index.ts";
import { checksOnCode, deliveredOf, ACTIONS } from "../vocab/index.ts";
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
  switch (g.kind) {
    case "action":
      return `${g.name} is an action: flaiwheel ${ACTIONS[g.target]?.verb ?? "takes it"}${when}.`;
    case "check":
      return `${g.name} is a check: flaiwheel runs \`${rt.config.checks[g.target] ?? g.target}\` on the committed tree${when}.`;
    case "approval":
      return `${g.name} is the owner's approval: flaiwheel asks${when}.`;
    case "wait":
      return `${g.name} is a wait: flaiwheel watches the world (${g.target})${when}.`;
    case "ai":
      return `${g.name} is ${g.target}'s AI goal: flaiwheel plans a run${when}.`;
  }
}

function stateText(rt: Runtime, entries: readonly Entry[], h: History, graph: FlatGraph, s: GoalState, run: string, issue: string): string {
  if (s.state === "producing" && s.producing?.kind === "run") {
    const r = s.producing.run;
    return r.run === run ? `producing (your run, ${run})` : `producing (${r.executor ?? s.goal.target} ${r.run} ${r.started ? "running" : "planned"})`;
  }
  if (s.state === "blocked") return s.state;
  if (s.state === "due") return `due${s.due ? ` (${dueText(s.due)})` : ""}`;
  // the row without its state glyph: the state is named in words before it
  return `${s.state} · ${goalDetail(rt, issue, entries, h, graph, s).replace(/^\S+ /, "")}`;
}

/**
 * The ordered blockers of a blocked goal, each with how it relates: `requires`, `redo-when` (a target of its
 * `redo-when:` with no version yet), `after` (people last).
 */
export function blockers(s: Pick<GoalState, "goal" | "blockedBy">): { rel: string; name: string }[] {
  const out: { rel: string; name: string }[] = [];
  const seen = new Set<string>();
  const add = (rel: string, name: string) => {
    if (seen.has(name)) return;
    seen.add(name);
    out.push({ rel, name });
  };
  for (const n of s.goal.requires) if (s.blockedBy.includes(n)) add("requires", n);
  for (const n of s.blockedBy) if (s.goal.redoWhen.includes(n)) add("redo-when", n);
  for (const n of s.blockedBy) add("after", n);
  return out;
}

/** The line of a blocker that is no goal: a `redo-when:` target with no version yet (`redo-when base: not observed yet`). */
export function unobservedLine(rel: string, name: string): string {
  return `${rel} ${versionKeyText(name)}: not observed yet`;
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
        lines.push(`${indent}${unobservedLine(b.rel, b.name)}`);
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
  else if (s.state !== "holds") {
    const info = h.runById.get(run);
    const checks = checksOnCode(graph);
    const part = info ? ` Your part: ${yourPart(graph.goals.find((g) => g.name === info.goal), checks)}.` : "";
    lines.push(`${makerSentence(target, rt, lines.length > 1)}${part}`);
  }
  return { ok: true, lines };
}
