import type { CapabilityModule } from "../types.ts";

export const decider: CapabilityModule = {
  name: "decider",
  mayChange: "nothing",
  runner: "subject-folder",
  readOnly: true,
  product: "decision",
  productIds: ["outcome"],
  reads: {},
  endsWith: "an outcome recorded",
};
