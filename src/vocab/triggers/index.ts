import type { TriggerModule } from "../types.ts";
import { issue } from "./issue.ts";

/** Registry: one line per trigger. */
export const TRIGGERS: Readonly<Record<string, TriggerModule>> = {
  issue,
};
