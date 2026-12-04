/** pr-merged, IO half: the subject's PR state in the forge (`open | merged | closed`), keyed by PR number. */
import { forge } from "../../runtime/context.ts";
import type { Sensor } from "../../runtime/effects.ts";
import { prMerged } from "./pr-merged.ts";

export const prMergedSensor: Sensor = (ctx) => {
  const pr = forge(ctx).forSubject(ctx.subject);
  return pr ? { sensor: prMerged.sensor, key: String(pr.number), value: pr.state } : undefined;
};
