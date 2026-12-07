/**
 * mark-ready (SPEC §8), pure half: mark the issue's PR ready. Recorded at each goal's version; its receipt is its
 * `door.finished`. It declares an undo (SPEC §5, §7.4): once its goal stops holding, the PR goes back to draft.
 */
import { z } from "zod";
import type { DoorModule } from "../types.ts";

export const markReady: DoorModule = {
  name: "mark-ready",
  params: z.strictObject({}),
  effect: "mark the PR ready",
  replay: "the PR is ready",
  touchesWorktree: false,
  makes: "receipt",
  // each goal's version (SPEC §5): any kind it may be on:, at that goal's own version
  reads: { code: "whole", text: "hash", decision: "whole", receipt: "whole", value: "whole" },
  undo: { effect: "return the PR to draft", replay: "the PR is a draft" },
  verb: "marks the PR ready",
};
