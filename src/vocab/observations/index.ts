import type { ObservationModule } from "../types.ts";
import { childrenMerged } from "./children-merged.ts";
import { depsMerged } from "./deps-merged.ts";
import { integratedTree } from "./integrated-tree.ts";
import { prCommentsResolved } from "./pr-comments-resolved.ts";
import { prMerged } from "./pr-merged.ts";

/** Registry: one line per observation. */
export const OBSERVATIONS: Readonly<Record<string, ObservationModule>> = {
  "pr-merged": prMerged,
  "pr-comments-resolved": prCommentsResolved,
  "deps-merged": depsMerged,
  "children-merged": childrenMerged,
  "integrated-tree": integratedTree,
};
