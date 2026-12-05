import type { CapabilityModule } from "../types.ts";
import { CAPABILITY_PARAMS, DEFAULT_SKILLS } from "./params.ts";
import { FLAIWHEEL_BASH } from "./policy.ts";

export const decider: CapabilityModule = {
  name: "decider",
  mayChange: "nothing",
  runner: "subject-folder",
  readOnly: true,
  product: "decision",
  productIds: ["outcome"],
  reads: {},
  endsWith: "an outcome recorded",
  params: CAPABILITY_PARAMS,
  defaultSkill: DEFAULT_SKILLS.decider,
  toolPolicy: {
    restricted: true,
    mode: "default",
    tools: ["Read", "Glob", "Grep", "Bash", "Skill"],
    allow: ["Read", "Glob", "Grep", FLAIWHEEL_BASH],
    deny: ["Edit", "Write", "NotebookEdit"],
    reads: ["inputs", "plugin"],
    checks: false, // it reads no repo
  },
};
