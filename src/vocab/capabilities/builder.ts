import type { CapabilityModule } from "../types.ts";

export const builder: CapabilityModule = {
  name: "builder",
  mayChange: "the worktree, branch story/<s>",
  runner: "worktree",
  readOnly: false,
  product: "code",
  productIds: ["diff", "tree"],
  reads: { decision: "whole", text: "whole" },
  endsWith: "work committed",
};
