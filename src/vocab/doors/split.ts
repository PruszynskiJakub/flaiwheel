import { z } from "zod";
import { Name } from "../../schema/common.ts";
import type { DoorModule } from "../types.ts";

/**
 * split (fan-out experiment, fanout-goals §2): makes a child subject for each slice of the approved table that has
 * none. Its receipt is the table and the children made. Key `<subject>/split/<n>` (the door-key rule).
 */
export const split: DoorModule = {
  name: "split",
  params: z.strictObject({ child: Name }),
  effect: "read slices.json; make story/<subject> and push it; start a child subject <subject>-<slice> under the child policy for each slice without one",
  replay: "the children whose journals exist are found, never made twice",
  touchesWorktree: false,
  product: "receipt",
  reads: { decision: "whole" },
};
