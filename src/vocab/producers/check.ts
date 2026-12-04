import type { ProducerRules } from "../types.ts";

/** A check (`run: <name>`): any name in repo.yaml `checks`; the command is repo config (SPEC §5, §9). */
export const check: ProducerRules = {
  product: "decision",
  reads: { code: "tree" },
};
