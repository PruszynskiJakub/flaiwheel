/**
 * open-pr (SPEC §8, §8.1), pure half: forbid scan; push the branch head commit to `story/<issue>` (never force); open a
 * draft PR if none, else push and set its body. Recorded at the text it is `on:` (the PR body) and, without a policy
 * edge, at the head commit it pushed, which is its receipt.
 */
import { z } from "zod";
import type { DoorModule } from "../types.ts";

export const openPr: DoorModule = {
  name: "open-pr",
  params: z.strictObject({ forbid: z.array(z.string().min(1)).optional() }),
  effect: "forbid scan; push the branch head commit to story/<issue> (never force); open a draft PR if none, else push and set its body",
  replay: "a PR for the issue with the body it would set, and the remote branch at the head commit",
  touchesWorktree: false,
  makes: "receipt",
  // on: a text goal (pr-delivery's description): that text is the PR's body
  reads: { text: "hash" },
  implied: ["head"],
  receiptVersion: "head",
  verb: "opens it",
  describe: ({ result, prDraft }) => {
    if (typeof result.pr !== "number") return undefined;
    return `PR #${result.pr}${prDraft(result.pr) ? " (draft)" : ""} at ${result.tree ?? "?"}`;
  },
};
