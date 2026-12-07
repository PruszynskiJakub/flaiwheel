/**
 * src/loader is pure (SPEC §14): no IO, clock, environment or randomness. The purity test scans every file here.
 * Files (as text) to one flat goal graph per policy (SPEC §4.2); executors (§3); explain; match; check.
 */
export * from "./types.ts";
export { loadPolicies, getPolicy } from "./load.ts";
export { parseIf, condText, evalCond, evalIf, isStatic, parsePinnedIf, type Cond } from "./expr.ts";
export { graphOrder } from "./order.ts";
export { peopleLastOf, toFlatGraph } from "./flat.ts";
export { makesOf, recordedAt, impliedOf, rulesOf, type RecordedAt, type Implied } from "./keywords.ts";
export { resolveExecutor, checkExecutors, type ResolvedExecutor, type ResolveResult, type ExecutorCode } from "./executors.ts";
export { explainPolicy, type ExplainOptions, type ExplainResult } from "./explain.ts";
export { matchPolicy, renderMatch, type MatchResult, type MatchLine } from "./match.ts";
export { renderCheck } from "./report.ts";
export { parseRepo, parsePolicy } from "./parse.ts";
