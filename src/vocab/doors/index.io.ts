/** Registry of door effects: one line per door, next to DOORS (the pure declarations). */
import type { DoorEffect } from "../context.io.ts";
import { commentEffect } from "./comment.io.ts";
import { isUndoKey } from "./key.ts";
import { markReadyEffect } from "./mark-ready.io.ts";
import { openPrEffect } from "./open-pr.io.ts";
import { updateBranchEffect } from "./update-branch.io.ts";

/**
 * A door's effect as the runtime calls it: a request whose key is an undo's (SPEC §5, §7.4) goes to the door's
 * `undo`, so the runtime crosses and replays an undo as any crossing. A door without `undo` fails such a request.
 */
export function routed(eff: DoorEffect): DoorEffect {
  return {
    async lookup(ctx, req) {
      if (!isUndoKey(req.key)) return eff.lookup(ctx, req);
      return eff.undo ? eff.undo.lookup(ctx, req) : undefined;
    },
    async effect(ctx, req) {
      if (!isUndoKey(req.key)) return eff.effect(ctx, req);
      if (!eff.undo) return { ok: false, result: { error: `${req.door} has no undo` }, versions: req.versions };
      return eff.undo.effect(ctx, req);
    },
    ...(eff.undo ? { undo: eff.undo } : {}),
  };
}

export const DOOR_EFFECTS: Readonly<Record<string, DoorEffect>> = {
  "open-pr": routed(openPrEffect),
  "update-branch": routed(updateBranchEffect),
  "mark-ready": routed(markReadyEffect),
  comment: routed(commentEffect),
};
