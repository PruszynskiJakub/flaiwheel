import { z } from "zod";
import type { DoorModule } from "../types.ts";

export const markReady: DoorModule = {
  name: "mark-ready",
  params: z.strictObject({}),
  effect: "mark the PR ready",
  replay: "the PR is ready",
  touchesWorktree: false,
  product: "receipt",
  reads: { decision: "whole" },
  verb: "marks the PR ready",
};
