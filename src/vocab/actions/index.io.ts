/** Registry of action effects: one line per action, next to ACTIONS (the pure declarations). */
import type { ActionEffect } from "../context.io.ts";
import { commentEffect } from "./comment.io.ts";
import { isUndoKey } from "./key.ts";
import { markReadyEffect } from "./mark-ready.io.ts";
import { openPrEffect } from "./open-pr.io.ts";
import { updateBranchEffect } from "./update-branch.io.ts";

/**
 * An action's effect as the runtime calls it: a request whose key is an undo's (SPEC §5, §7.4) goes to the action's
 * `undo`, so the runtime takes and replays an undo as any action. An action without `undo` fails such a request.
 */
export function routed(eff: ActionEffect): ActionEffect {
  return {
    async lookup(ctx, req) {
      if (!isUndoKey(req.key)) return eff.lookup(ctx, req);
      return eff.undo ? eff.undo.lookup(ctx, req) : undefined;
    },
    async effect(ctx, req) {
      if (!isUndoKey(req.key)) return eff.effect(ctx, req);
      if (!eff.undo) return { ok: false, result: { error: `${req.action} has no undo` }, versions: req.versions };
      return eff.undo.effect(ctx, req);
    },
    ...(eff.undo ? { undo: eff.undo } : {}),
  };
}

export const ACTION_EFFECTS: Readonly<Record<string, ActionEffect>> = {
  "open-pr": routed(openPrEffect),
  "update-branch": routed(updateBranchEffect),
  "mark-ready": routed(markReadyEffect),
  comment: routed(commentEffect),
};
