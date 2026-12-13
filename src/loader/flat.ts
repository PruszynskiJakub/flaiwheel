/** The flat graph `issue.started` pins (SPEC §4.2), and people last (SPEC §7.1). Pure. */
import type { FlatGoal, FlatGraph } from "../schema/index.ts";
import { parseDuration } from "../schema/index.ts";
import { effectiveRedoWhen } from "./redo-when.ts";
import type { Work } from "./work.ts";

type PeopleShape = Pick<FlatGoal, "name" | "kind" | "redoWhen">;

/** `$change` and `$files` are both the code: for people last they are one target. */
function targetOf(t: string): string {
  return t === "$change" || t === "$files" ? "$code" : t;
}

/** For an approval: the check and AI goals redone on any of the same things, in graph order. */
export function peopleLastOf(goal: PeopleShape, goals: readonly PeopleShape[]): string[] {
  if (goal.kind !== "approval") return [];
  const targets = new Set(goal.redoWhen.map(targetOf));
  return goals
    .filter((g) => g.name !== goal.name && (g.kind === "check" || g.kind === "ai"))
    .filter((g) => g.redoWhen.some((t) => targets.has(targetOf(t))))
    .map((g) => g.name);
}

/** The pinned shape: goals in graph order, executor names as written, effective redo-when, limits in milliseconds. */
export function toFlatGraph(work: Work, order: readonly string[]): FlatGraph {
  const goals: FlatGoal[] = order.map((n) => {
    const g = work.goals.get(n)!;
    const out: FlatGoal = { name: g.name, kind: g.kind, target: g.target, requires: [...g.requires], redoWhen: effectiveRedoWhen(g) };
    if (g.make) out.make = [...g.make];
    if (g.ifFails !== undefined) out.ifFails = g.ifFails;
    if (g.skills) out.skills = [...g.skills];
    if (g.do !== undefined) out.do = g.do;
    if (g.with !== undefined) out.with = g.with;
    if (g.description !== undefined) out.description = g.description;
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
  return { policy: work.name, starts: work.starts, source: work.file, goals, done: [...work.done], limits };
}
