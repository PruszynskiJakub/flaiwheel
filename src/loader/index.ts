/**
 * src/loader is pure (SPEC §14): no IO, clock, environment or randomness. The purity test scans every file here.
 * Files (as text) to one flat goal graph per policy; checks; explain; match.
 */
export * from "./types.ts";
export { loadPolicies, getPolicy } from "./load.ts";
export { parseIf, condText, evalCond, evalIf, isStatic, parsePinnedIf, type Cond } from "./expr.ts";
export { graphOrder } from "./order.ts";
export { peopleLastOf, toFlatGraph } from "./flat.ts";
export { explainPolicy, type ExplainOptions, type ExplainResult } from "./explain.ts";
export { matchPolicy, renderMatch, type MatchResult, type MatchLine } from "./match.ts";
export { renderCheck } from "./report.ts";
export { applyCrewOverride, modelFamily, staffLine } from "./crew.ts";
export { parseRepo, parseCrew, parseTeam, parsePolicy } from "./parse.ts";
export { knownSkills, skillsOf } from "./skills.ts";
