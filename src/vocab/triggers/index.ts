import type { TriggerModule } from "../types.ts";
import { childOf } from "./child-of.ts";
import { issue } from "./issue.ts";

/** Registry: one line per trigger. */
export const TRIGGERS: Readonly<Record<string, TriggerModule>> = {
  issue,
  "child-of": childOf,
};
