import type { ActionModule } from "../types.ts";
import { comment } from "./comment.ts";
import { markReady } from "./mark-ready.ts";
import { openPr } from "./open-pr.ts";
import { updateBranch } from "./update-branch.ts";

export { actionKey, isUndoKey, undoKey } from "./key.ts";
export { describeForbidden, diffSources, forbidTerms, scanForbidden, unquotePath, withPaths, type ForbidHit, type ForbidSource } from "./forbid.ts";

/** Registry: one line per action (SPEC §5: exactly these four in v1). */
export const ACTIONS: Readonly<Record<string, ActionModule>> = {
  "open-pr": openPr,
  "update-branch": updateBranch,
  "mark-ready": markReady,
  comment,
};
