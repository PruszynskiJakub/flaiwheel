import { z } from "zod";
import type { DoorModule } from "../types.ts";

export const openPr: DoorModule = {
  name: "open-pr",
  params: z.strictObject({ wall: z.array(z.string().min(1)).optional() }),
  effect: "wall scan; push story/<subject> (never force); open a draft PR if none, else only push",
  replay: "a PR for the subject and the remote branch at the tree",
  touchesWorktree: false,
  product: "receipt",
  reads: {},
  implied: ["tree"],
};
