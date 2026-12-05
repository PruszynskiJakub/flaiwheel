/** Registry of observation sensors: one line per observation, next to OBSERVATIONS (the pure declarations). */
import type { Sensor } from "../../runtime/effects.ts";
import { childrenMergedSensor } from "./children-merged.io.ts";
import { depsMergedSensor } from "./deps-merged.io.ts";
import { integratedTreeSensor } from "./integrated-tree.io.ts";
import { prCommentsSensor } from "./pr-comments-resolved.io.ts";
import { prMergedSensor } from "./pr-merged.io.ts";

export const OBSERVATION_SENSORS: Readonly<Record<string, Sensor>> = {
  "pr-merged": prMergedSensor,
  "pr-comments-resolved": prCommentsSensor,
  "deps-merged": depsMergedSensor,
  "children-merged": childrenMergedSensor,
  "integrated-tree": integratedTreeSensor,
};
