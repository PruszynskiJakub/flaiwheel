/**
 * comment (SPEC §8), pure half: post the text of the goal it is `on:` (`comment.md`) as one comment on the issue.
 * Recorded at that text's hash; its receipt is its `door.finished`. It takes no params and touches no worktree.
 */
import { z } from "zod";
import type { DoorModule } from "../types.ts";

/** The author the tracker shows for a comment flaiwheel posts. */
export const COMMENT_AUTHOR = "flaiwheel";

export const comment: DoorModule = {
  name: "comment",
  params: z.strictObject({}),
  effect: "post the text of the goal it is on: as one comment on the issue",
  replay: "a comment on the issue with that text",
  touchesWorktree: false,
  makes: "receipt",
  reads: { text: "hash" },
  verb: "posts it as one comment on the issue",
  describe: ({ result }) => (typeof result.summary === "string" ? result.summary : undefined),
};
