import type { PredicateModule } from "../types.ts";

/** `size <cmp> n`: the number of changed lines. */
export const size: PredicateModule = {
  name: "size",
  type: "number",
  args: { min: 0, max: 0 },
  static: false,
  eval(_args, inputs) {
    return inputs.size;
  },
};
