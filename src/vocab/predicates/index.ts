import type { PredicateModule } from "../types.ts";
import { extendsPredicate } from "./extends.ts";
import { labels } from "./labels.ts";
import { onlyPaths } from "./only-paths.ts";
import { paths } from "./paths.ts";
import { policy } from "./policy.ts";
import { size } from "./size.ts";

/** Registry: one line per predicate. */
export const PREDICATES: Readonly<Record<string, PredicateModule>> = {
  paths,
  "only-paths": onlyPaths,
  labels,
  size,
  policy,
  extends: extendsPredicate,
};
