/**
 * Door keys (SPEC §8): `<issue>/<goal>/<n>`, n counting crossings for that goal; an undo's key (SPEC §5, §7.4) is
 * `<issue>/<goal>/undo-<n>`, n counting undos for that goal. The key alone tells an undo from a crossing.
 */
export function doorKey(issue: string, goal: string, n: number): string {
  return `${issue}/${goal}/${n}`;
}

/** The key of a door's n-th undo for a goal. */
export function undoKey(issue: string, goal: string, n: number): string {
  return `${issue}/${goal}/undo-${n}`;
}

/** Whether a door key is an undo's. */
export function isUndoKey(key: string): boolean {
  return /\/undo-[1-9][0-9]*$/.test(key);
}
