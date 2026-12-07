/**
 * Vocabulary (SPEC §5): one file per entry, one registry per kind. These are the pure halves: declarations, schemas
 * and version rules. src/vocab is pure unless a file ends in `.io.ts`.
 */
export * from "./types.ts";
export { globMatch, globToRegExp } from "./glob.ts";
export { STARTS } from "./starts/index.ts";
export { DOORS, doorKey, undoKey, isUndoKey, describeForbidden, forbidTerms, scanForbidden } from "./doors/index.ts";
export { COMMENT_AUTHOR } from "./doors/comment.ts";
export { OBSERVATIONS } from "./observe/index.ts";
export { PREDICATES } from "./conditions/index.ts";
export { CHECK_ENV, CHECK_RULES } from "./check.ts";
export { APPROVE_RULES } from "./approve.ts";
export * from "./delivered/index.ts";
