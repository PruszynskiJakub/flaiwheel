import { z } from "zod";
import type { DoorModule } from "../types.ts";

export const openPr: DoorModule = {
  name: "open-pr",
  params: z.strictObject({ wall: z.array(z.string().min(1)).optional() }),
  effect:
    "wall scan; push the branch head commit to story/<subject> (never force); open a draft PR if none, else push and set its body",
  replay: "a PR for the subject with the body it would set, and the remote branch at the head commit",
  touchesWorktree: false,
  product: "receipt",
  // on: a text goal (pr-delivery's description): that text is the PR's body (NOTES, Rulings 2026-12-06)
  reads: { text: "hash" },
  implied: ["head"],
  receiptVersion: "head",
  verb: "opens it",
  describe: ({ result, prDraft }) => {
    if (typeof result.pr !== "number") return undefined;
    return `PR #${result.pr}${prDraft(result.pr) ? " (draft)" : ""} at ${result.tree ?? "?"}`;
  },
};
