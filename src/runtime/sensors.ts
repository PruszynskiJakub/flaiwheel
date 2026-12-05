/**
 * The kernel's own sensors (NOTES.md, chunk 3): `base` (key the subject's base, which its trigger declares; value its sha) and `branch`
 * (key `story/<subject>`, value `{ diff | null, tree, head, paths, size }`), and writing an observation only when
 * its value changed (SPEC §6).
 */
import { SENSOR } from "../kernel/index.ts";
import type { Entry, EntryOf } from "../schema/index.ts";
import { changedLines, changedPaths, diffId, revParse, treeOf } from "../util/git.ts";
import { canonical } from "../util/hash.ts";
import { branchExists } from "../util/worktree.ts";
import { baseRef, remote, storyBranch, type SubjectContext } from "./context.ts";
import type { Observation, Sensor } from "./effects.ts";

/** The base: fetched from the remote. */
export const baseSensor: Sensor = (ctx) => {
  const sha = remote(ctx).fetchBase(ctx.config.base);
  return { sensor: SENSOR.base, key: ctx.config.base, value: sha };
};

/** The story branch against the base: diff id (null when empty), tree, head commit, changed paths, changed lines. */
export const branchSensor: Sensor = (ctx) => branchSensorAt(ctx);

/** The story branch as it was at `commit` (default its head): a builder's evidence is for its head at its end. */
export function branchSensorAt(ctx: Parameters<Sensor>[0], commit?: string): ReturnType<Sensor> {
  const branch = storyBranch(ctx.subject);
  if (!branchExists(ctx.repo, branch)) return undefined;
  const head = commit ?? `refs/heads/${branch}`;
  const base = baseRef(ctx);
  return {
    sensor: SENSOR.branch,
    key: branch,
    value: {
      diff: diffId(ctx.repo, base, head),
      tree: treeOf(ctx.repo, head),
      head: revParse(ctx.repo, head),
      paths: changedPaths(ctx.repo, base, head),
      size: changedLines(ctx.repo, base, head),
    },
  };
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
