import type { RedoRule, WaitModule } from "../types.ts";
import { prCiPassed } from "./pr-ci-passed.ts";
import { prCommentsResolved } from "./pr-comments-resolved.ts";
import { prMerged } from "./pr-merged.ts";

/** Registry: one line per wait (SPEC §5). */
export const WAITS: Readonly<Record<string, WaitModule>> = {
  "pr-merged": prMerged,
  "pr-comments-resolved": prCommentsResolved,
  "pr-ci-passed": prCiPassed,
};

/** A wait's `redo-when:` (SPEC §5): nothing; it holds on the latest observed value. */
export const WAIT_REDO: RedoRule = { tokens: [], goals: [], allowed: "nothing (a wait is never redone)" };
