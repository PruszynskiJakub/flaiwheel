import type { CapabilityModule } from "../types.ts";
import { CAPABILITY_PARAMS, DEFAULT_SKILLS } from "./params.ts";

export const writer: CapabilityModule = {
  name: "writer",
  mayChange: "subjects/<s>/spec.md only",
  runner: "subject-folder",
  readsRepoAt: "base",
  readOnly: false,
  product: "text",
  productIds: ["text"],
  reads: {},
  endsWith: "spec.md written",
  params: CAPABILITY_PARAMS,
  defaultSkill: DEFAULT_SKILLS.writer,
};
