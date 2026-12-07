/** Registry of the observe entries' reads of the world: one line per entry, next to OBSERVATIONS (the pure declarations). */
import type { Sensor } from "../context.io.ts";
import { prCommentsSensor } from "./pr-comments-resolved.io.ts";
import { prMergedSensor } from "./pr-merged.io.ts";

export const OBSERVATION_SENSORS: Readonly<Record<string, Sensor>> = {
  "pr-merged": prMergedSensor,
  "pr-comments-resolved": prCommentsSensor,
};
