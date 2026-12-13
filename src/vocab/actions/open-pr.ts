/**
 * open-pr (SPEC §8, §8.1), pure half: forbid scan; push the branch head commit to `story/<issue>` (never force); open a
 * draft PR if none, else push and set its body. Recorded at its `redo-when:`: the file goal it names (the PR body)
 * and `$branch`, the head commit it pushed, which is its receipt.
 */
import { z } from "zod";
import type { ActionModule } from "../types.ts";

export const openPr: ActionModule = {
  name: "open-pr",
  params: z.strictObject({ forbid: z.array(z.string().min(1)).optional() }),
  effect: "forbid scan; push the branch head commit to story/<issue> (never force); open a draft PR if none, else push and set its body",
  replay: "a PR for the issue with the body it would set, and the remote branch at the head commit",
  touchesWorktree: false,
  makes: "receipt",
  // the file goal it names is the PR body; $branch: pushed again once the head commit changes
  redoWhen: {
    tokens: ["$branch"],
    goals: ["files"],
    required: ["$branch"],
    maxGoals: 1,
    default: ["$branch"],
    allowed: "$branch, plus at most one goal that makes files (the PR body)",
  },
  receiptVersion: "$branch",
  verb: "opens it",
  describe: ({ result, prDraft }) => {
    if (typeof result.pr !== "number") return undefined;
    return `PR #${result.pr}${prDraft(result.pr) ? " (draft)" : ""} at ${result.tree ?? "?"}`;
  },
};
