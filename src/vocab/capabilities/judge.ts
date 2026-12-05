import type { CapabilityModule } from "../types.ts";
import { CAPABILITY_PARAMS, DEFAULT_SKILLS } from "./params.ts";
import { FLAIWHEEL_BASH } from "./policy.ts";

export const judge: CapabilityModule = {
  name: "judge",
  mayChange: "nothing",
  runner: "snapshot",
  readOnly: true,
  product: "decision",
  productIds: ["evidence"],
  reads: { code: "diff" },
  endsWith: "findings raised or resolved",
  params: CAPABILITY_PARAMS,
  defaultSkill: DEFAULT_SKILLS.judge,
  toolPolicy: {
    restricted: true,
    mode: "default",
    tools: ["Read", "Glob", "Grep", "Bash", "Skill"],
    allow: ["Read", "Glob", "Grep", FLAIWHEEL_BASH],
    deny: ["Edit", "Write", "NotebookEdit"],
    reads: ["run", "subject"], // its run folder holds its inputs and its plugin; it has no tool that writes
    checks: true,
  },
};
