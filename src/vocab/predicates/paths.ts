import { globMatch } from "../glob.ts";
import type { PredicateModule } from "../types.ts";

/** `paths(glob, …)`: some changed path matches some glob. */
export const paths: PredicateModule = {
  name: "paths",
  type: "bool",
  args: { min: 1, max: Infinity },
  static: false,
  eval(args, inputs) {
    if (inputs.paths === undefined) return undefined;
    return inputs.paths.some((p) => args.some((g) => globMatch(g, p)));
  },
};
