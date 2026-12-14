/** Registry of the wait entries' reads of the world: one line per entry, next to WAITS (the pure declarations). */
import type { WorldReader } from "../context.io.ts";
import { readPrCi } from "./pr-ci-passed.io.ts";
import { readPrComments } from "./pr-comments-resolved.io.ts";
import { readPrMerged } from "./pr-merged.io.ts";

export const WAIT_READERS: Readonly<Record<string, WorldReader>> = {
  "pr-merged": readPrMerged,
  "pr-comments-resolved": readPrComments,
  "pr-ci-passed": readPrCi,
};
