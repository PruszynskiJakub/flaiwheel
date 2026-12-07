/**
 * The runtime's own reads of the world (SPEC §12): `base` (key the base branch, value its sha) and `branch` (key
 * `story/<issue>`, value `{ diff | null, tree, head, paths, size }`), and writing an observation only when its value
 * changed (SPEC §6).
 */
import { OBSERVED } from "../kernel/index.ts";
import type { Entry, EntryOf } from "../schema/index.ts";
import { canonical } from "../util/hash.ts";
import { readBranchAt } from "../vocab/context.io.ts";
import type { IssueContext } from "./context.ts";
import type { Observation, WorldReader } from "./effects.ts";

/** The story branch as it was at `commit` (default its head). */
export { readBranchAt };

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
