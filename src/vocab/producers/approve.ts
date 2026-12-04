import type { ProducerRules } from "../types.ts";

/** An approval (`approve: owner`): a `decided` entry, bound to the diff of code or the hash of text (SPEC §5). */
export const approve: ProducerRules = {
  product: "decision",
  reads: { code: "diff", text: "hash" },
};
