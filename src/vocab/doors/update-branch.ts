import { z } from "zod";
import type { DoorModule } from "../types.ts";

export const updateBranch: DoorModule = {
  name: "update-branch",
  params: z.strictObject({}),
  effect: "fetch base; merge it into the branch; push (conflict: abort, fail with the files)",
  replay: "the branch contains the base sha",
  touchesWorktree: true,
  product: "receipt",
  reads: { code: "tree" },
  readsBase: true,
  implied: ["tree"],
  receiptVersion: "base",
  verb: "merges the base into the branch",
  describe: ({ versions, base }) => `contains ${base()} ${versions?.base ?? "?"}`,
};
