import type { CapabilityModule } from "../types.ts";
import { CAPABILITY_PARAMS, DEFAULT_SKILLS } from "./params.ts";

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
};
