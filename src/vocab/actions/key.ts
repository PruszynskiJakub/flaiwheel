/**
 * Action keys (SPEC §8): `<issue>/<goal>/<n>`, n counting takings for that goal; an undo's key (SPEC §5, §7.4) is
 * `<issue>/<goal>/undo-<n>`, n counting undos for that goal. The key alone tells an undo from a taking.
 */
export function actionKey(issue: string, goal: string, n: number): string {
  return `${issue}/${goal}/${n}`;
}

/** The key of an action's n-th undo for a goal. */
export function undoKey(issue: string, goal: string, n: number): string {
  return `${issue}/${goal}/undo-${n}`;
}

/** Whether an action key is an undo's. */
export function isUndoKey(key: string): boolean {
  return /\/undo-[1-9][0-9]*$/.test(key);
}
