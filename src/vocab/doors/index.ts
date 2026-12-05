import type { DoorModule } from "../types.ts";
import { label } from "./label.ts";
import { markReady } from "./mark-ready.ts";
import { mergeIntoParent } from "./merge-into-parent.ts";
import { openPr } from "./open-pr.ts";
import { split } from "./split.ts";
import { updateBranch } from "./update-branch.ts";

export { doorKey } from "./key.ts";

/** Registry: one line per door. */
export const DOORS: Readonly<Record<string, DoorModule>> = {
  "open-pr": openPr,
  "update-branch": updateBranch,
  "mark-ready": markReady,
  label,
  split,
  "merge-into-parent": mergeIntoParent,
};
