/**
 * `flaiwheel policy migrate <issue>` (SPEC §4.2, GOLDENS 16): pin the issue's policy as the current files
 * flatten it, as an owner `policy.migrated { graph }`. All evidence is kept; states are derived again from the
 * journal under the new graph, so a goal whose evidence is still at the current versions still holds and a door
 * that was crossed stays crossed.
 */
import { readHistory } from "../kernel/index.ts";
import { isIssueId, type FlatGoal, type FlatGraph } from "../schema/index.ts";
import { canonical } from "../util/hash.ts";
import { failed, ok, refused, withRetry, type CommandResult } from "./owner.ts";
import { issueContext, type Runtime } from "./repo.ts";

/**
 * A goal without what an added or removed goal implies (references to it), for comparison. Its source stays: a goal
 * a home policy names is its own whole (SPEC §4.2), so a goal now from another file has changed (GOLDENS 16's
 * `pr changed`, whose only other change is a `needs:` on the added goal).
 */
function comparable(g: FlatGoal, added: Set<string>): string {
  const drop = (xs: readonly string[] | undefined) => xs?.filter((x) => !added.has(x));
  return canonical({ ...g, on: drop(g.on), needs: drop(g.needs), peopleLast: drop(g.peopleLast) });
}

/**
 * How `next` differs from `pinned`, in words: `+ goal` added, `- goal` removed, `goal changed` (beyond what an
 * added or removed goal implies: a `needs:` on it, a people-last entry), `done changed`, `limits changed`,
 * `starts changed`, `if changed` (the policy's), `order changed` (graph order of the goals both have). When none of
 * these names it but the flat graphs still differ (the sources or ancestors they came from):
 * `sources changed`. GOLDENS 16: `+ second-review, pr changed`. Empty
 * exactly when the two graphs are the same, so `migrate` writes whenever the pin would change.
 */
export function graphDiff(pinned: FlatGraph, next: FlatGraph): string[] {
  const before = new Map(pinned.goals.map((g) => [g.name, g]));
  const after = new Map(next.goals.map((g) => [g.name, g]));
  const added = [...after.keys()].filter((n) => !before.has(n));
  const removed = [...before.keys()].filter((n) => !after.has(n));
  const implied = new Set([...added, ...removed]);
  const out: string[] = [...added.map((n) => `+ ${n}`), ...removed.map((n) => `- ${n}`)];
  for (const [n, g] of after) {
    const old = before.get(n);
    if (old && comparable(old, implied) !== comparable(g, implied)) out.push(`${n} changed`);
  }
  const differs = (a: unknown, b: unknown) => canonical(a) !== canonical(b);
  if (differs(pinned.done, next.done)) out.push("done changed");
  if (differs(pinned.limits, next.limits)) out.push("limits changed");
  if (differs(pinned.starts, next.starts)) out.push("starts changed");
  if (differs(pinned.if, next.if)) out.push("if changed");
  const both = (xs: string[]) => xs.filter((n) => before.has(n) && after.has(n));
  if (differs(both([...before.keys()]), both([...after.keys()]))) out.push("order changed");
  if (out.length === 0 && differs(pinned, next)) out.push("sources changed");
  return out;
}

/** The issue's policy as the current files flatten it, or why there is none. */
export function currentGraph(rt: Runtime, policy: string): FlatGraph | string {
  if (!rt.load.ok) return `the current files are refused: ${rt.load.refusals.map((r) => r.message).join("; ")}`;
  const p = rt.load.policies.find((x) => x.name === policy);
  if (!p?.graph) return `policy ${policy} is no longer in the files`;
  return p.graph;
}

/** The status line when the pin differs from the files (GOLDENS 16), else undefined. */
export function pinDiffLine(rt: Runtime, issue: string, pinned: FlatGraph): string | undefined {
  const next = currentGraph(rt, pinned.policy);
  if (typeof next === "string") return undefined;
  const diff = graphDiff(pinned, next);
  if (diff.length === 0) return undefined;
  return `pinned graph differs from the current files (${diff.join(", ")}) -> flaiwheel policy migrate ${issue}`;
}

export function migrate(rt: Runtime, issue: string): CommandResult {
  if (!isIssueId(issue)) return failed(`not an issue: ${issue}`, 2);
  const ctx = issueContext(rt, issue);
  if (ctx.journal.entries.length === 0) return failed(`no issue ${issue}`);
  return withRetry(ctx, () => {
    const h = readHistory(ctx.journal.entries);
    const pinned = h.pinned;
    if (!pinned) return failed(`no issue ${issue}`);
    if (h.closed) return refused(`refused: ${issue} is closed (${h.closed.data.reason})`);
    const next = currentGraph(rt, pinned.policy);
    if (typeof next === "string") return failed(`cannot migrate ${issue}: ${next}`);
    const diff = graphDiff(pinned, next);
    if (diff.length === 0) return ok(`${issue} already runs under the current ${pinned.policy} graph; nothing written`);
    const e = ctx.journal.append("owner", { kind: "policy.migrated", data: { graph: next } });
    return ok(`migrated ${issue}: ${diff.join(", ")}; evidence kept (${e.id})`);
  });
}
