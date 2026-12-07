/** Registry of door effects: one line per door, next to DOORS (the pure declarations). */
import type { DoorEffect } from "../context.io.ts";
import { commentEffect } from "./comment.io.ts";
import { markReadyEffect } from "./mark-ready.io.ts";
import { openPrEffect } from "./open-pr.io.ts";
import { updateBranchEffect } from "./update-branch.io.ts";

export const DOOR_EFFECTS: Readonly<Record<string, DoorEffect>> = {
  "open-pr": openPrEffect,
  "update-branch": updateBranchEffect,
  "mark-ready": markReadyEffect,
  comment: commentEffect,
};
