/** The flattened graph `issue.started` pins (SPEC §4.2), and people last (SPEC §7.1). Pure. */
import type { FlatGoal, FlatGraph } from "../schema/index.ts";
import { parseDuration } from "../schema/index.ts";
import type { Work } from "./work.ts";

type PeopleShape = Pick<FlatGoal, "name" | "keyword" | "on">;

/** For an approve goal: the check and `by:` goals `on:` any of the same targets (not `base`), in graph order. */
export function peopleLastOf(goal: PeopleShape, goals: readonly PeopleShape[]): string[] {
  if (goal.keyword !== "approve") return [];
  const targets = goal.on.filter((t) => t !== "base");
  return goals
    .filter((g) => g.name !== goal.name && (g.keyword === "check" || g.keyword === "by"))
    .filter((g) => g.on.some((t) => targets.includes(t)))
    .map((g) => g.name);
}

/** The pinned shape: goals in graph order, executor names as written, limits in milliseconds. */
export function toFlatGraph(work: Work, order: readonly string[]): FlatGraph {
  const goals: FlatGoal[] = order.map((n) => {
    const g = work.goals.get(n)!;
    const out: FlatGoal = { name: g.name, keyword: g.keyword, target: g.target, on: [...g.on], needs: [...g.needs], source: g.source };
    if (g.delivers) {
      out.delivers = { ...g.delivers };
      if (g.delivers.files) out.delivers.files = [...g.delivers.files];
    }
    if (g.skills) out.skills = [...g.skills];
    if (g.do !== undefined) out.do = g.do;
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
    extends: [...work.chain],
    sources: [...work.sources],
    goals,
    done: [...work.done],
    limits,
  };
  if (work.starts) graph.starts = work.starts;
  if (work.if) graph.if = [...work.if];
  return graph;
}
