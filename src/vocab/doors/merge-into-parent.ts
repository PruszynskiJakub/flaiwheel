import { z } from "zod";
import type { DoorModule } from "../types.ts";

/**
 * merge-into-parent (fan-out experiment, fanout-goals §2): merges the subject's branch into its parent's,
 * `story/<parent>`, with `--no-ff`; pushes it and marks the subject's PR merged. A conflict aborts and fails with the files.
 */
export const mergeIntoParent: DoorModule = {
  name: "merge-into-parent",
  params: z.strictObject({}),
  effect: "in the parent's worktree, git merge --no-ff story/<subject> into story/<parent>; push (never forced); mark the PR merged (conflict: abort, fail with the files)",
  replay: "story/<parent> contains the branch head and the PR is merged",
  touchesWorktree: true,
  product: "receipt",
  reads: {},
  implied: ["tree"],
};
