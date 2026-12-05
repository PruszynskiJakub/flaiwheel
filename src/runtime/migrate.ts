/**
 * `flaiwheel policy migrate <subject>` (SPEC §4.2, GOLDENS 16): pin the subject's policy as the current files
 * flatten it, as an owner `policy.migrated { graph }`. All evidence is kept; states are derived again from the
 * journal under the new graph, so a goal whose evidence is still at the current versions still holds and a door
 * that was crossed stays crossed.
 */
import { readHistory } from "../kernel/index.ts";
import { isSubjectId, type FlatGoal, type FlatGraph } from "../schema/index.ts";
import { canonical } from "../util/hash.ts";
import { defaultSkillOf } from "../vocab/capabilities/params.ts";
import { failed, ok, refused, withRetry, type CommandResult } from "./owner.ts";
import { subjectContext, type Runtime } from "./repo.ts";

/** A goal without what an added or removed goal implies (references to it) and its sources, for comparison. */
function comparable(g: FlatGoal, added: Set<string>): string {
  const drop = (xs: readonly string[] | undefined) => xs?.filter((x) => !added.has(x));
  const { source: _source, ...rest } = g;
  return canonical({ ...rest, on: drop(g.on), needs: drop(g.needs), peopleLast: drop(g.peopleLast) });
}

/**
 * A graph pinned before skills (882f575) has no `with.skills` on its `by:` goals; the runtime reads that as the
 * capability's default skill (`skillsOf`), so for comparison it is written in, and such a pin isn't reported changed.
 */
function withDefaultSkills(g: FlatGraph): FlatGraph {
  if (g.goals.every((x) => x.producer.kind !== "by" || x.with?.skills !== undefined)) return g;
  return {
    ...g,
    goals: g.goals.map((x) => (x.producer.kind !== "by" || x.with?.skills !== undefined ? x : { ...x, with: { skills: [defaultSkillOf(x.producer.name)], ...(x.with ?? {}) } })),
  };
}

/**
 * How `next` differs from `pinned`, in words: `+ goal` added, `- goal` removed, `~ goal` changed (beyond what an
 * added or removed goal implies: a `needs:` on it, a people-last entry), `~ done`, `~ limits`, `~ starts`, `~ if`
 * (the policy's), `~ order` (graph order of the goals both have). When none of these names it but the flat graphs
 * still differ (the sources, overlays or ancestors they came from, a goal's source label): `~ sources`. Empty
 * exactly when the two graphs are the same, so `migrate` writes whenever the pin would change.
 */
export function graphDiff(pinnedAsWritten: FlatGraph, next: FlatGraph): string[] {
  const pinned = withDefaultSkills(pinnedAsWritten);
  const before = new Map(pinned.goals.map((g) => [g.name, g]));
  const after = new Map(next.goals.map((g) => [g.name, g]));
  const added = [...after.keys()].filter((n) => !before.has(n));
  const removed = [...before.keys()].filter((n) => !after.has(n));
  const implied = new Set([...added, ...removed]);
  const out: string[] = [...added.map((n) => `+ ${n}`), ...removed.map((n) => `- ${n}`)];
  for (const [n, g] of after) {
    const old = before.get(n);
    if (old && comparable(old, implied) !== comparable(g, implied)) out.push(`~ ${n}`);
  }
  const differs = (a: unknown, b: unknown) => canonical(a) !== canonical(b);
  if (differs(pinned.done, next.done)) out.push("~ done");
  if (differs(pinned.limits, next.limits)) out.push("~ limits");
  if (differs(pinned.starts, next.starts)) out.push("~ starts");
  if (differs(pinned.if, next.if)) out.push("~ if");
  const both = (xs: string[]) => xs.filter((n) => before.has(n) && after.has(n));
  if (differs(both([...before.keys()]), both([...after.keys()]))) out.push("~ order");
  if (out.length === 0 && differs(pinned, next)) out.push("~ sources");
  return out;
}

/** The subject's policy as the current files flatten it, or why there is none. */
export function currentGraph(rt: Runtime, policy: string): FlatGraph | string {
  if (!rt.load.ok) return `the current files are refused: ${rt.load.refusals.map((r) => r.message).join("; ")}`;
  const p = rt.load.policies.find((x) => x.name === policy);
  if (!p?.graph) return `policy ${policy} is no longer in the files`;
  return p.graph;
}

/** The status line when the pin differs from the files (GOLDENS 16), else undefined. */
export function pinDiffLine(rt: Runtime, subject: string, pinned: FlatGraph): string | undefined {
  const next = currentGraph(rt, pinned.policy);
  if (typeof next === "string") return undefined;
  const diff = graphDiff(pinned, next);
  if (diff.length === 0) return undefined;
  return `pinned graph differs from the current files (${diff.join(", ")}) -> flaiwheel policy migrate ${subject}`;
}

export function migrate(rt: Runtime, subject: string): CommandResult {
  if (!isSubjectId(subject)) return failed(`not a subject: ${subject}`, 2);
  const ctx = subjectContext(rt, subject);
  if (ctx.journal.entries.length === 0) return failed(`no subject ${subject}`);
  return withRetry(ctx, () => {
    const h = readHistory(ctx.journal.entries);
    const pinned = h.pinned;
    if (!pinned) return failed(`no subject ${subject}`);
    if (h.closed) return refused(`refused: ${subject} is closed (${h.closed.data.reason})`);
    const next = currentGraph(rt, pinned.policy);
    if (typeof next === "string") return failed(`cannot migrate ${subject}: ${next}`);
    const diff = graphDiff(pinned, next);
    if (diff.length === 0) return ok(`${subject} already runs under the current ${pinned.policy} graph; nothing written`);
    const e = ctx.journal.append("owner", { kind: "policy.migrated", data: { graph: next } });
    return ok(`migrated ${subject}: ${diff.join(", ")}; evidence kept (${e.id})`);
  });
}
