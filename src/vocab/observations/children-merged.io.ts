/**
 * children-merged, IO half: the subject's latest ok split table against its children's journals
 * (`<subject>-<slice>`): `subject.closed landed` is merged, closed otherwise abandoned. Keyed by the subject.
 */
import type { Sensor } from "../../runtime/effects.ts";
import { siblingClosed } from "../triggers/child-of.io.ts";
import { latestSplitTable } from "../triggers/child-of.ts";
import { childrenMerged, childStatus } from "./children-merged.ts";

export const childrenMergedSensor: Sensor = (ctx) => {
  const table = latestSplitTable(ctx.journal.entries);
  if (!table) return undefined;
  return { sensor: childrenMerged.sensor, key: ctx.subject, value: childStatus(table, (id) => siblingClosed(ctx, ctx.subject, id)) };
};
