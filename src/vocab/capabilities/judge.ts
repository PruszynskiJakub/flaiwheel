import type { CapabilityModule } from "../types.ts";
import { CAPABILITY_PARAMS, DEFAULT_SKILLS } from "./params.ts";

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
};
