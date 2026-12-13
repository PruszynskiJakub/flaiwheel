/**
 * mark-ready (SPEC §8), pure half: mark the issue's PR ready. Recorded at each goal its `redo-when:` names; its receipt is its
 * `action.finished`. It declares an undo (SPEC §5, §7.4): once its goal stops holding, the PR goes back to draft.
 */
import { z } from "zod";
import { ALL_SORTS, type ActionModule } from "../types.ts";

export const markReady: ActionModule = {
  name: "mark-ready",
  params: z.strictObject({}),
  effect: "mark the PR ready",
  replay: "the PR is ready",
  touchesWorktree: false,
  makes: "receipt",
  // goal names only, each at that goal's own version (SPEC §5); none: recorded at no version (ruling R14)
  redoWhen: { tokens: [], goals: ALL_SORTS, allowed: "goal names only, or nothing" },
  undo: { effect: "return the PR to draft", replay: "the PR is a draft" },
  verb: "marks the PR ready",
};
