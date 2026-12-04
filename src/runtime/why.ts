/**
 * `flaiwheel why <goal>` (SPEC §11, GOLDENS 2): read-only. The goal's state and, when it isn't holding, what it
 * waits for, as a tree: each goal it needs (then each it is `on:`, then people-last goals) that doesn't hold,
 * descending into the blocked ones, every goal shown once. The last line says who produces the goal and what the
 * calling run's part is. Nothing is written.
 */
import { goalStates, readHistory, type GoalState, type History } from "../kernel/index.ts";
import { capabilityOf, type Capability, type Entry, type FlatGoal, type FlatGraph } from "../schema/index.ts";
import type { SubjectContext } from "./context.ts";
import type { Runtime } from "./repo.ts";
import { goalDetail } from "./status.ts";

export type WhyResult = { ok: true; lines: string[] } | { ok: false; error: string };

/** How each door is crossed, in words. */
const DOOR_VERB: Record<string, string> = {
  "open-pr": "opens it",
  "update-branch": "merges the base into the branch",
  "mark-ready": "marks the PR ready",
  label: "labels the issue",
};

/** The calling run's part, by capability. `checks` are the checks the policy runs on code. */
export function yourPart(cap: Capability, checks: string[]): string {
  switch (cap) {
    case "builder":
      return ["commit", ...checks.map((c) => `\`flaiwheel check ${c}\``), "`flaiwheel end ok`"].join(", then ");
    case "writer":
      return "write spec.md, then `flaiwheel end ok`";
    case "judge":
      return "raise or resolve findings, then `flaiwheel end ok`";
    case "decider":
      return "`flaiwheel outcome <outcome> --note <why>`, then `flaiwheel end ok`";
  }
}

/** Who produces the goal; ` once these hold` only when blockers are listed above it. */
function producerSentence(g: FlatGoal, rt: Runtime, blocked: boolean): string {
  const p = g.producer;
  const when = blocked ? " once these hold" : "";
  switch (p.kind) {
    case "door":
      return `${g.name} is a door: flaiwheel ${DOOR_VERB[p.name] ?? "crosses it"}${when}.`;
    case "run":
      return `${g.name} is a check: flaiwheel runs \`${rt.config.checks[p.name] ?? p.name}\` on the committed tree${when}.`;
    case "approve":
      return `${g.name} is the owner's approval: flaiwheel asks${when}.`;
    case "observe":
      return `${g.name} is watched in the world (${p.name})${when}.`;
    case "by":
      return `${g.name} is a ${p.name}'s goal: flaiwheel plans a run${when}.`;
  }
}

function stateText(rt: Runtime, entries: readonly Entry[], h: History, graph: FlatGraph, s: GoalState, run: string, subject: string): string {
  if (s.state === "producing" && s.producing?.kind === "run") {
    const r = s.producing.run;
    return r.run === run ? `producing (your run, ${run})` : `producing (${r.capability} ${r.run} ${r.started ? "running" : "planned"})`;
  }
  if (s.state === "blocked" || s.state === "off") return s.state;
  if (s.state === "due") return `due${s.dueReason ? ` (${s.dueReason})` : ""}`;
  return `${s.state} · ${goalDetail(rt, subject, entries, h, graph, s)}`;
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

export function explainWhy(rt: Runtime, ctx: SubjectContext, run: string, goal: string): WhyResult {
  const entries = ctx.journal.entries;
  const h = readHistory(entries);
  const graph = h.pinned;
  if (!graph) return { ok: false, error: `no subject ${ctx.subject}` };
  const target = graph.goals.find((g) => g.name === goal);
  if (!target) return { ok: false, error: `no goal ${goal} in ${ctx.subject} (goals: ${graph.goals.map((g) => g.name).join(", ")})` };
  const states = goalStates(entries, graph);
  const lines: string[] = [];
  const shown = new Set<string>([goal]);
  const text = (s: GoalState) => stateText(rt, entries, h, graph, s, run, ctx.subject);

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
  if (h.closed) lines.push(`${ctx.subject} is closed (${h.closed.data.reason}).`);
  else if (s.state !== "holds" && s.state !== "off") {
    const info = h.runById.get(run);
    const cap = info ? capabilityOf(info.capability) : undefined;
    const checks = graph.goals.filter((g) => g.producer.kind === "run" && g.on.includes("code")).map((g) => g.producer.name);
    const part = cap ? ` Your part: ${yourPart(cap, checks)}.` : "";
    lines.push(`${producerSentence(target, rt, lines.length > 1)}${part}`);
  }
  return { ok: true, lines };
}
