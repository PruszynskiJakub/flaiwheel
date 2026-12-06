/**
 * Vocabulary (SPEC §5): one file per entry, one registry per kind. These are the pure halves:
 * declarations, schemas and product rules. src/vocab is pure unless a file ends in `.io.ts`.
 */
export * from "./types.ts";
export { globMatch, globToRegExp } from "./glob.ts";
export { TRIGGERS } from "./triggers/index.ts";
export { CAPABILITY_MODULES, defaultSkillOf } from "./capabilities/index.ts";
export { DOOR_COMMANDS, DOORS_DENIED, FLAIWHEEL_BASH, WEB_TOOLS, WRITE_TOOLS } from "./capabilities/policy.ts";
export { capabilityModule, grantRefusals, mayChangeOf, readsRepo, toolPolicyOf, workspaceOf, type ExecScope, type GrantNeeds, type Grants, type Workspace, type WriteScope } from "./grants.ts";
export { BUILTIN_SKILLS, CAPABILITY_PARAMS } from "./capabilities/params.ts";
export { END_CHECKS } from "./capabilities/ends/index.ts";
export { goalModule, goalModuleRefusals } from "./capabilities/goal.ts";
export { DOORS, doorKey } from "./doors/index.ts";
export { OBSERVATIONS } from "./observations/index.ts";
export { PREDICATES } from "./predicates/index.ts";
export { check as CHECK_RULES } from "./producers/check.ts";
export { approve as APPROVE_RULES } from "./producers/approve.ts";
