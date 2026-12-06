import { z } from "zod";
import type { DoorModule } from "../types.ts";

export const label: DoorModule = {
  name: "label",
  params: z.strictObject({}),
  effect: "add triage:<outcome> and one comment with the outcome's note",
  replay: "the label is there",
  touchesWorktree: false,
  product: "receipt",
  reads: { decision: "whole" },
  verb: "labels the issue",
};
