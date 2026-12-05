import type { CapabilityModule } from "../types.ts";
import { CAPABILITY_PARAMS, DEFAULT_SKILLS } from "./params.ts";

export const builder: CapabilityModule = {
  name: "builder",
  mayChange: "the worktree, branch story/<s>",
  runner: "worktree",
  readOnly: false,
  product: "code",
  productIds: ["diff", "tree"],
  reads: { decision: "whole", text: "whole" },
  endsWith: "work committed",
  params: CAPABILITY_PARAMS,
  defaultSkill: DEFAULT_SKILLS.builder,
  toolPolicy: {
    restricted: false, // the repo's own CLAUDE.md, skills and settings load
    mode: "bypass", // nobody answers a prompt; it works in its own worktree
    allow: [],
    deny: [],
    reads: ["subject", "plugin"],
    checks: false, // it runs anything
  },
};
