import type { CapabilityModule } from "../types.ts";

export const writer: CapabilityModule = {
  name: "writer",
  mayChange: "subjects/<s>/spec.md only",
  runner: "subject-folder",
  readOnly: false,
  product: "text",
  productIds: ["text"],
  reads: {},
  endsWith: "spec.md written",
};
