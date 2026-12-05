/**
 * The kernel's own sensors (NOTES.md, chunk 3): `base` (key the subject's base, which its trigger declares; value its sha) and `branch`
 * (key `story/<subject>`, value `{ diff | null, tree, head, paths, size }`), and writing an observation only when
 * its value changed (SPEC §6).
 */
import { SENSOR } from "../kernel/index.ts";
import type { Entry, EntryOf } from "../schema/index.ts";
import { canonical } from "../util/hash.ts";
import { branchSensorAt } from "../vocab/context.io.ts";
import type { SubjectContext } from "./context.ts";
import type { Observation, Sensor } from "./effects.ts";

/** The story branch as it was at `commit` (default its head); shared with the integrated-tree sensor. */
export { branchSensorAt };

/** The base: fetched from the remote. */
export const baseSensor: Sensor = (ctx) => {
  const sha = ctx.remote.fetchBase(ctx.config.base);
  return { sensor: SENSOR.base, key: ctx.config.base, value: sha };
};

/** The story branch against the base: diff id (null when empty), tree, head commit, changed paths, changed lines. */
export const branchSensor: Sensor = (ctx) => branchSensorAt(ctx);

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
