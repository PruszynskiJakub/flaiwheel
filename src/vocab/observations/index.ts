import type { ObservationModule } from "../types.ts";
import { prCommentsResolved } from "./pr-comments-resolved.ts";
import { prMerged } from "./pr-merged.ts";

/** Registry: one line per observe entry (SPEC §5). */
export const OBSERVATIONS: Readonly<Record<string, ObservationModule>> = {
  "pr-merged": prMerged,
  "pr-comments-resolved": prCommentsResolved,
};
