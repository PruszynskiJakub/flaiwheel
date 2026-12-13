/**
 * Vocabulary (SPEC §5): one file per entry, one registry per kind. These are the pure halves: declarations, schemas
 * and `redo-when:` rules. src/vocab is pure unless a file ends in `.io.ts`.
 */
export * from "./types.ts";
export { STARTS } from "./starts/index.ts";
export { ACTIONS, actionKey, undoKey, isUndoKey, describeForbidden, forbidTerms, scanForbidden } from "./actions/index.ts";
export { COMMENT_AUTHOR } from "./actions/comment.ts";
export { WAITS, WAIT_REDO } from "./waits/index.ts";
export { CHECK_ENV, CHECK_MAKES, CHECK_REDO } from "./check.ts";
export { APPROVAL_MAKES, APPROVAL_REDO } from "./approval.ts";
export * from "./delivered/index.ts";
