import { z } from "zod";
import type { ObserveModule } from "../types.ts";

const Value = z.strictObject({ open: z.array(z.string().min(1)) });

/** Failed while a comment is open, else holds. */
export const prCommentsResolved: ObserveModule = {
  name: "pr-comments-resolved",
  watch: "pr-comments",
  wake: "forge PR comments",
  value: Value,
  state(value) {
    return Value.parse(value).open.length > 0 ? "failed" : "holds";
  },
  describe(_key, value) {
    const open = Value.parse(value).open;
    return open.length > 0 ? `${open.length} open: ${open.join(", ")}` : "0 open";
  },
  makes: "value",
  reads: {},
};
