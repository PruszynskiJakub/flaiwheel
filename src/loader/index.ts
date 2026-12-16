/**
 * src/loader is pure (SPEC §14): no IO, clock, environment or randomness. The purity test scans every file here.
 * Files (as text) to one flat goal graph per policy (SPEC §4.2); executors (§3); explain; match; check.
 */
export * from "./types.ts";
export { loadPolicies, getPolicy } from "./load.ts";
export { graphOrder } from "./order.ts";
export { peopleLastOf, toFlatGraph } from "./flat.ts";
export {
  ALL_SORTS,
  effectiveRedoWhen,
  isRedoToken,
  redoRuleOf,
  sortOf,
  sortText,
  verbText,
  type GoalSort,
  type RedoRule,
} from "./redo-when.ts";
export { requiresClosure } from "./work.ts";
export { resolveExecutor, checkExecutors, type ResolvedExecutor, type ResolveResult, type ExecutorCode } from "./executors.ts";
export { explainPolicy, type ExplainOptions, type ExplainResult } from "./explain.ts";
export { lookupPolicy, matchPolicy, policyLabels, renderMatch, runnablePolicies, type ListedIssue, type PolicyLookup } from "./match.ts";
export { renderCheck } from "./report.ts";
export { parseRepo, parsePolicy } from "./parse.ts";
