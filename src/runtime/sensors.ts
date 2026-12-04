/**
 * The kernel's own sensors (NOTES.md, chunk 3): `base` (key the base name, value its sha) and `branch`
 * (key `story/<subject>`, value `{ diff | null, tree, paths, size }`), and writing an observation only when
 * its value changed (SPEC §6).
 */
import { SENSOR } from "../kernel/index.ts";
import type { Entry, EntryOf } from "../schema/index.ts";
import { changedLines, changedPaths, diffId, treeOf } from "../util/git.ts";
import { branchExists } from "../util/worktree.ts";
import { baseRef, remote, storyBranch, type SubjectContext } from "./context.ts";
import type { Observation, Sensor } from "./effects.ts";

/** The base: fetched from the remote. */
export const baseSensor: Sensor = (ctx) => {
  const sha = remote(ctx).fetchBase(ctx.config.base);
  return { sensor: SENSOR.base, key: ctx.config.base, value: sha };
};

/** The story branch against the base: diff id (null when empty), tree, changed paths, changed lines. */
export const branchSensor: Sensor = (ctx) => {
  const branch = storyBranch(ctx.subject);
  if (!branchExists(ctx.repo, branch)) return undefined;
  const head = `refs/heads/${branch}`;
  const base = baseRef(ctx);
  return {
    sensor: SENSOR.branch,
    key: branch,
    value: {
      diff: diffId(ctx.repo, base, head),
      tree: treeOf(ctx.repo, head),
      paths: changedPaths(ctx.repo, base, head),
      size: changedLines(ctx.repo, base, head),
    },
  };
};

/** JSON with sorted keys, so equal values compare equal. */
function canonical(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`)
    .join(",")}}`;
}

/** The latest observed value of a sensor (any key). */
export function lastObserved(entries: readonly Entry[], sensor: string): EntryOf<"observed"> | undefined {
  return entries.findLast((e): e is EntryOf<"observed"> => e.kind === "observed" && e.data.sensor === sensor);
}

/** Write `observed` when the value (or key) differs from the sensor's latest; returns the entry, if written. */
export function recordObservation(ctx: SubjectContext, obs: Observation | undefined): EntryOf<"observed"> | undefined {
  if (!obs) return undefined;
  const prev = lastObserved(ctx.journal.entries, obs.sensor);
  if (prev && prev.data.key === obs.key && canonical(prev.data.value) === canonical(obs.value)) return undefined;
  return ctx.journal.append("world", { kind: "observed", data: { sensor: obs.sensor, key: obs.key, value: obs.value } }) as EntryOf<"observed">;
}
