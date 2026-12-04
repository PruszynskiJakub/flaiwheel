import type { CapabilityModule } from "../types.ts";

export const judge: CapabilityModule = {
  name: "judge",
  mayChange: "nothing",
  runner: "snapshot",
  readOnly: true,
  product: "decision",
  productIds: ["evidence"],
  reads: { code: "diff" },
  endsWith: "findings raised or resolved",
};
