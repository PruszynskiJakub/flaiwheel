import { z } from "zod";
import type { ObserveModule } from "../types.ts";

const Value = z.enum(["open", "merged", "closed"]);

/** Pending until merged; a PR closed without merging fails. */
export const prMerged: ObserveModule = {
  name: "pr-merged",
  watch: "pr-merged",
  wake: "forge PR merged",
  value: Value,
  state(value) {
    const v = Value.parse(value);
    return v === "merged" ? "holds" : v === "closed" ? "failed" : "pending";
  },
  describe(key, value) {
    const v = Value.parse(value);
    return v === "merged" ? `PR #${key} merged` : v === "closed" ? `PR #${key} closed without merging` : `PR #${key} not merged`;
  },
  makes: "value",
  reads: {},
};
