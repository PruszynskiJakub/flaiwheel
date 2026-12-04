import type { Capability } from "../../schema/common.ts";
import type { CapabilityModule } from "../types.ts";
import { builder } from "./builder.ts";
import { decider } from "./decider.ts";
import { judge } from "./judge.ts";
import { writer } from "./writer.ts";

/** Registry: one line per capability. */
export const CAPABILITY_MODULES: Readonly<Record<Capability, CapabilityModule>> = {
  writer,
  builder,
  judge,
  decider,
};
