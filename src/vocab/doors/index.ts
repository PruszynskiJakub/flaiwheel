import type { DoorModule } from "../types.ts";
import { comment } from "./comment.ts";
import { markReady } from "./mark-ready.ts";
import { openPr } from "./open-pr.ts";
import { updateBranch } from "./update-branch.ts";

export { doorKey, isUndoKey, undoKey } from "./key.ts";
export { describeForbidden, diffSources, forbidTerms, scanForbidden, unquotePath, withPaths, type ForbidHit, type ForbidSource } from "./forbid.ts";

/** Registry: one line per door (SPEC §5: exactly these four in v1). */
export const DOORS: Readonly<Record<string, DoorModule>> = {
  "open-pr": openPr,
  "update-branch": updateBranch,
  "mark-ready": markReady,
  comment,
};
