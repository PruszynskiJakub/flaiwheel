/**
 * deps-merged, IO half: the child's `depends_on` (its relation's row) against its siblings' journals. A sibling has
 * landed when its journal has `subject.closed landed`. The table is the parent's latest split, so a replacement
 * made after this child was split counts; keyed by the parent subject.
 */
import type { Sensor } from "../../runtime/effects.ts";
import { childRelation, parentEntries, siblingClosed } from "../triggers/child-of.io.ts";
import { latestSplitTable } from "../triggers/child-of.ts";
import { coveredDeps, depsMerged } from "./deps-merged.ts";

export const depsMergedSensor: Sensor = (ctx) => {
  const rel = childRelation(ctx);
  if (!rel) return undefined;
  const table = latestSplitTable(parentEntries(ctx, rel)) ?? rel.table;
  const landed = table.filter((r) => r.id !== rel.slice.id && siblingClosed(ctx, rel.parent, r.id) === "landed").map((r) => r.id);
  const needs = rel.slice.depends_on;
  return { sensor: depsMerged.sensor, key: rel.parent, value: { needs, covered: coveredDeps(needs, table, landed) } };
};
