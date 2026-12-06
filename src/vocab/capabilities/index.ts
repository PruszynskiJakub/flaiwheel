import { capabilityOf, type Capability } from "../../schema/common.ts";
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

/**
 * The default skill of a capability ref: its module's `defaultSkill` for a bare ref, else its module's
 * `refSkillPrefix` and the part after the slash (`judge/security` → `review-security`, `writer/slice` →
 * `flaiwheel-slice`). Here, not in params.ts, which the modules import.
 */
export function defaultSkillOf(ref: string): string {
  // the loader writes defaults in before it refuses an unknown capability: none for a bare ref, `flaiwheel-<part>` else
  const mod = CAPABILITY_MODULES[capabilityOf(ref)] as CapabilityModule | undefined;
  const slash = ref.indexOf("/");
  return slash < 0 ? (mod?.defaultSkill as string) : `${mod?.refSkillPrefix ?? "flaiwheel-"}${ref.slice(slash + 1)}`;
}
