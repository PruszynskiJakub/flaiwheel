/**
 * Undo (SPEC §5, §7.4): an action whose module declares `undo` has its effect taken back once its goal stops holding
 * after a taking that went through (mark-ready: the PR back to draft). Its takings and undos share the goal's
 * `action.requested`/`action.finished` entries and are told apart by the key alone (`<issue>/<goal>/undo-<n>`). Pure.
 * No action is named here: whether an action has an undo is its module's declaration.
 */
import type { EntryOf, FlatGoal } from "../schema/index.ts";
import { isUndoKey } from "../vocab/index.ts";
import { escalationApprovedFor, last, type History } from "./history.ts";
import { actionOf } from "./versions.ts";

/** The latest undo of a goal that went through (`action.finished ok` with an undo's key). */
export function lastUndone(h: History, goal: string): EntryOf<"action.finished"> | undefined {
  return (h.actionFinished.get(goal) ?? []).findLast((e) => e.data.ok && isUndoKey(e.data.key));
}

/**
 * The `action.finished` entries that are an action's evidence (SPEC §6): its takings since its last undo that went
 * through. An undo is never evidence: after one, the goal has none until it is taken again.
 */
export function takings(h: History, goal: string): EntryOf<"action.finished">[] {
  const from = lastUndone(h, goal)?.seq ?? 0;
  return (h.actionFinished.get(goal) ?? []).filter((e) => !isUndoKey(e.data.key) && e.seq > from);
}

/** How many takings (or undos) of a goal were requested: the next key's n is one more (SPEC §8). */
export function requested(h: History, goal: string, undo: boolean): number {
  return (h.actionRequested.get(goal) ?? []).filter((e) => isUndoKey(e.data.key) === undo).length;
}

/** Whether an undo of any of `goals` went through after `seq`. */
export function undoneSince(h: History, goals: Iterable<string>, seq: number): boolean {
  for (const g of goals) if ((lastUndone(h, g)?.seq ?? 0) > seq) return true;
  return false;
}

/**
 * The undo an action owes, judged on its entries alone (the caller checks that the goal no longer holds):
 * - `owed`: its last time taken went through and was not undone; no undo was asked since, or the last one failed and
 *   the escalation about that failure was approved (go on: try again);
 * - `failed`: the last undo asked since that taking failed and no approved escalation lets it be tried again;
 * - undefined: nothing to take back (no undo declared, no taking that went through, already undone), or an undo is
 *   requested and not finished (the runtime replays it, SPEC §8).
 */
export function pendingUndo(h: History, goal: FlatGoal): { kind: "owed" } | { kind: "failed"; finished: EntryOf<"action.finished"> } | undefined {
  if (goal.kind !== "action" || !actionOf(goal).undo) return undefined;
  const taken = last((h.actionFinished.get(goal.name) ?? []).filter((e) => !isUndoKey(e.data.key)));
  if (!taken?.data.ok) return undefined;
  const req = (h.actionRequested.get(goal.name) ?? []).findLast((e) => isUndoKey(e.data.key) && e.seq > taken.seq);
  if (!req) return { kind: "owed" };
  const fin = (h.actionFinished.get(goal.name) ?? []).find((e) => e.data.key === req.data.key);
  if (!fin || fin.data.ok) return undefined;
  return escalationApprovedFor(h, fin.seq) ? { kind: "owed" } : { kind: "failed", finished: fin };
}
