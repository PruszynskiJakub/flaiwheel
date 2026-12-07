/** pr-merged, IO half: the issue's PR state in the forge (`open | merged | closed`), keyed by PR number. */
import type { Sensor } from "../context.io.ts";
import { prMerged } from "./pr-merged.ts";

export const prMergedSensor: Sensor = (ctx) => {
  const pr = ctx.forge.forIssue(ctx.issue);
  return pr ? { name: prMerged.sensor, key: String(pr.number), value: pr.state } : undefined;
};
