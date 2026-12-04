import type { PredicateModule } from "../types.ts";

/** `extends(name)`: the policy extends this one, directly or through a parent. */
export const extendsPredicate: PredicateModule = {
  name: "extends",
  type: "bool",
  args: { min: 1, max: 1 },
  static: true,
  eval(args, facts) {
    if (facts.extends === undefined) return undefined;
    return facts.extends.includes(args[0]!);
  },
};
