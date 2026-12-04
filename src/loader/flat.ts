/** The flattened graph `subject.started` pins (SPEC §4.2), and people last (SPEC §7.1). Pure. */
import type { FlatGoal, FlatGraph } from "../schema/index.ts";
import { parseDuration } from "../schema/index.ts";
import type { Work } from "./work.ts";

/** For an approve goal: the check and agent goals `on:` any of the same targets, in graph order. */
export function peopleLastOf(goal: Pick<FlatGoal, "name" | "producer" | "on">, goals: readonly Pick<FlatGoal, "name" | "producer" | "on">[]): string[] {
  if (goal.producer.kind !== "approve") return [];
  const targets = goal.on.filter((t) => t !== "base");
  return goals
    .filter((g) => g.name !== goal.name && (g.producer.kind === "run" || g.producer.kind === "by"))
    .filter((g) => g.on.some((t) => targets.includes(t)))
    .map((g) => g.name);
}

export function toFlatGraph(work: Work, order: readonly string[]): FlatGraph {
  const goals: FlatGoal[] = order.map((n) => {
    const g = work.goals.get(n)!;
    const out: FlatGoal = {
      name: g.name,
      producer: { ...g.producer },
      on: [...g.on],
      needs: [...g.needs],
      source: [...g.source],
    };
    if (g.rework !== undefined) out.rework = g.rework;
    if (g.if && g.if.length > 0) out.if = [...g.if];
    if (g.with !== undefined) out.with = g.with;
    return out;
  });
  for (const g of goals) {
    const pl = peopleLastOf(g, goals);
    if (pl.length > 0) g.peopleLast = pl;
  }
  const limits: FlatGraph["limits"] = {};
  if (work.limits.rework !== undefined) limits.rework = work.limits.rework;
  if (work.limits.time !== undefined) limits.time = parseDuration(work.limits.time);
  if (work.limits.wait !== undefined) limits.wait = parseDuration(work.limits.wait);
  const graph: FlatGraph = {
    policy: work.name,
    sources: [...work.sources],
    overlays: work.overlays.filter((o) => o.state === "applied").map((o) => o.label),
    goals,
    done: [...work.done],
    limits,
  };
  if (work.chain.length > 0) graph.extends = [...work.chain];
  if (work.starts) graph.starts = work.starts;
  if (work.if) graph.if = [...work.if];
  return graph;
}
