/** pr-merged, IO half: the subject's PR state in the forge (`open | merged | closed`), keyed by PR number. */

import type { Sensor } from "../context.io.ts";
import { prMerged } from "./pr-merged.ts";

export const prMergedSensor: Sensor = (ctx) => {
  const pr = ctx.forge.forSubject(ctx.subject);
  return pr ? { sensor: prMerged.sensor, key: String(pr.number), value: pr.state } : undefined;
};
