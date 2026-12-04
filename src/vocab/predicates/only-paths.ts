import { globMatch } from "../glob.ts";
import type { PredicateModule } from "../types.ts";

/** `only-paths(glob, …)`: there are changed paths and every one matches some glob. */
export const onlyPaths: PredicateModule = {
  name: "only-paths",
  type: "bool",
  args: { min: 1, max: Infinity },
  static: false,
  eval(args, inputs) {
    if (inputs.paths === undefined) return undefined;
    return inputs.paths.length > 0 && inputs.paths.every((p) => args.some((g) => globMatch(g, p)));
  },
};
