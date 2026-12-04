import type { PredicateModule } from "../types.ts";

/** `labels(a, …)`: the issue has every one of these labels. */
export const labels: PredicateModule = {
  name: "labels",
  type: "bool",
  args: { min: 1, max: Infinity },
  static: false,
  eval(args, facts) {
    if (facts.labels === undefined) return undefined;
    const have = facts.labels;
    return args.every((l) => have.includes(l));
  },
};
