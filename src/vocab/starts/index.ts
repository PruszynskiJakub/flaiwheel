import type { StartsModule } from "../types.ts";
import { issue } from "./issue.ts";

/** Registry: one line per `starts` entry (SPEC §5: `issue` in v1). */
export const STARTS: Readonly<Record<string, StartsModule>> = {
  issue,
};
