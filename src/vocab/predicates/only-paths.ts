import { globMatch } from "../glob.ts";
import type { PredicateModule } from "../types.ts";

/** `only-paths(glob, …)`: there are changed paths and every one matches some glob. */
export const onlyPaths: PredicateModule = {
  name: "only-paths",
  type: "bool",
  args: { min: 1, max: Infinity },
  static: false,
  eval(args, facts) {
    if (facts.paths === undefined) return undefined;
    return facts.paths.length > 0 && facts.paths.every((p) => args.some((g) => globMatch(g, p)));
  },
};
