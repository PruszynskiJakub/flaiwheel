/**
 * The runtime's own reads of the world: the tracker's list of visible issues, `issue` (key the issue number, value
 * `{ labels, assignee }`), `base` (key the base branch, value its sha) and `branch` (key `story/<issue>`, value
 * `{ diff | null, tree, head, paths, size }`), and writing an observation only when its value changed.
 */
import { latestObserved, OBSERVED, type History } from "../kernel/index.ts";
import type { Entry, EntryOf } from "../schema/index.ts";
import { canonical } from "../util/hash.ts";
import { matchPolicy, type ListedIssue, type LoadResult, type PolicyLookup } from "../loader/index.ts";
import { issueNumberOf, readBranchAt } from "../vocab/context.io.ts";
import type { IssueContext, RepoContext } from "./context.ts";
import type { Observation, WorldReader } from "./effects.ts";

/** The story branch as it was at `commit` (default its head). */
export { readBranchAt };

export type IssueListing = { ok: true; issue: ListedIssue & { body: string } } | { ok: false; number: number; file: string; error: string };

/**
 * The tracker's list of visible issues, and whether it is whole: a known issue missing from a whole list has left it.
 * A malformed issue is listed as an error, never fatal. A failed list throws (a `GhError`), and nothing is taken as gone.
 */
export function listIssues(ctx: RepoContext): { listings: IssueListing[]; whole: boolean } {
  const listings = ctx.tracker
    .list()
    .map((r) =>
      r.ok
        ? { ok: true as const, issue: { number: r.issue.number, title: r.issue.title, body: r.issue.body, labels: r.issue.labels, assignee: r.issue.assignee } }
        : r,
    );
  return { listings, whole: ctx.tracker.whole() };
}

/** The issue as the tracker holds it now. */
export const readIssue: WorldReader = (ctx) => {
  const n = issueNumberOf(ctx);
  const r = ctx.tracker.read(n);
  if (!r?.ok) return undefined;
  return { name: OBSERVED.issue, key: String(n), value: { labels: r.issue.labels, assignee: r.issue.assignee } };
};

/** The base: fetched from the remote. */
export const readBase: WorldReader = (ctx) => {
  const sha = ctx.remote.fetchBase(ctx.config.base);
  return { name: OBSERVED.base, key: ctx.config.base, value: sha };
};

/** The story branch against the base: diff id (null when empty), tree, head commit, changed paths, changed lines. */
export const readBranch: WorldReader = (ctx) => readBranchAt(ctx);

/** The latest observed value of a name (any key). */
export function lastObserved(entries: readonly Entry[], name: string): EntryOf<"observed"> | undefined {
  return entries.findLast((e): e is EntryOf<"observed"> => e.kind === "observed" && e.data.name === name);
}

/** Write `observed` when the value (or key) differs from the name's latest; returns the entry, if written. */
export function recordObservation(ctx: IssueContext, obs: Observation | undefined): EntryOf<"observed"> | undefined {
  if (!obs) return undefined;
  const prev = lastObserved(ctx.journal.entries, obs.name);
  if (prev && prev.data.key === obs.key && canonical(prev.data.value) === canonical(obs.value)) return undefined;
  return ctx.journal.append("world", { kind: "observed", data: { name: obs.name, key: obs.key, value: obs.value } }) as EntryOf<"observed">;
}

/** The policy lookup on the issue as last observed; undefined while no `observed issue` has its labels. */
export function observedLookup(load: LoadResult, owner: string, h: History): PolicyLookup | undefined {
  const seen = latestObserved(h, OBSERVED.issue)?.data.value as { labels?: unknown; assignee?: unknown } | null | undefined;
  if (!seen || typeof seen !== "object" || !Array.isArray(seen.labels)) return undefined;
  const listed = { number: 0, title: "", labels: seen.labels.map(String), assignee: typeof seen.assignee === "string" ? seen.assignee : null };
  return matchPolicy(load, listed, owner);
}
