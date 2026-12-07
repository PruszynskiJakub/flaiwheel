/** Registry of the observe entries' reads of the world: one line per entry, next to OBSERVATIONS (the pure declarations). */
import type { WorldReader } from "../context.io.ts";
import { readPrComments } from "./pr-comments-resolved.io.ts";
import { readPrMerged } from "./pr-merged.io.ts";

export const OBSERVE_READERS: Readonly<Record<string, WorldReader>> = {
  "pr-merged": readPrMerged,
  "pr-comments-resolved": readPrComments,
};
