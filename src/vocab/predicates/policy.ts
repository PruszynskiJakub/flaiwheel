import type { PredicateModule } from "../types.ts";

/** `policy(name)`: the subject's policy is this one. */
export const policy: PredicateModule = {
  name: "policy",
  type: "bool",
  args: { min: 1, max: 1 },
  static: true,
  eval(args, inputs) {
    if (inputs.policy === undefined) return undefined;
    return inputs.policy === args[0];
  },
};
