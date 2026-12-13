/**
 * comment (SPEC §8), pure half: post the text of the file goal its `redo-when:` names (`comment.md`) as one comment
 * on the issue. Recorded at that text's hash; its receipt is its `action.finished`. It takes no params and touches no worktree.
 */
import { z } from "zod";
import type { ActionModule } from "../types.ts";

/** The author the tracker shows for a comment flaiwheel posts. */
export const COMMENT_AUTHOR = "flaiwheel";

export const comment: ActionModule = {
  name: "comment",
  params: z.strictObject({}),
  effect: "post the text of the file goal its redo-when: names as one comment on the issue",
  replay: "a comment on the issue with that text",
  touchesWorktree: false,
  makes: "receipt",
  redoWhen: { tokens: [], goals: ["files"], minGoals: 1, maxGoals: 1, allowed: "exactly one goal that makes files (the text posted)" },
  verb: "posts it as one comment on the issue",
  describe: ({ result }) => (typeof result.summary === "string" ? result.summary : undefined),
};
