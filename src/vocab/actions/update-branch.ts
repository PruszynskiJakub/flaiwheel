/**
 * update-branch (SPEC §8), pure half: fetch the base, merge it into the branch, push. Recorded at `$main` and `$files`
 * as they are after its effect (the base it merged, the tree it left); its receipt is the base. It touches the worktree.
 */
import { z } from "zod";
import type { ActionModule } from "../types.ts";

export const updateBranch: ActionModule = {
  name: "update-branch",
  params: z.strictObject({}),
  effect: "fetch base; merge it into the branch; push (conflict: abort, fail with the files)",
  replay: "the branch contains the base sha",
  touchesWorktree: true,
  makes: "receipt",
  redoWhen: { tokens: ["$main", "$files"], goals: [], exact: true, default: ["$main", "$files"], allowed: "$main and $files" },
  receiptVersion: "$main",
  verb: "merges the base into the branch",
  describe: ({ versions, base }) => `contains ${base()} ${versions?.["$main"] ?? "?"}`,
};
