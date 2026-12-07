/** mark-ready (SPEC §8), pure half: mark the issue's PR ready. Recorded at each goal's version; its receipt is its `door.finished`. */
import { z } from "zod";
import type { DoorModule } from "../types.ts";

export const markReady: DoorModule = {
  name: "mark-ready",
  params: z.strictObject({}),
  effect: "mark the PR ready",
  replay: "the PR is ready",
  touchesWorktree: false,
  makes: "receipt",
  reads: { decision: "whole" },
  verb: "marks the PR ready",
};
