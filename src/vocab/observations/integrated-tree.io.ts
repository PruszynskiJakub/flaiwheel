/** integrated-tree, IO half: the subject's local story branch, read like the branch sensor; keyed by the branch. */
import { storyBranch } from "../../runtime/context.ts";
import type { Sensor } from "../../runtime/effects.ts";
import { branchSensorAt } from "../../runtime/sensors.ts";
import { integratedTree } from "./integrated-tree.ts";

export const integratedTreeSensor: Sensor = (ctx) => {
  const b = branchSensorAt(ctx)?.value as { diff: string | null; tree: string; head: string } | undefined;
  return {
    sensor: integratedTree.sensor,
    key: storyBranch(ctx.subject),
    value: b ? { diff: b.diff, tree: b.tree, head: b.head } : { diff: null, tree: null, head: null },
  };
};
