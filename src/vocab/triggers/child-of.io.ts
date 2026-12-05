/**
 * The child-of trigger, IO half: the child's relation read back from its journal (its first entry,
 * `observed { sensor: child-of, key: <parent>, value: { parent, slice, table } }`), and the parent's journal.
 */
import { readJournal } from "../../journal/index.ts";
import { closedReason, relationOf, type SubjectContext } from "../../runtime/context.ts";
import type { Entry } from "../../schema/index.ts";
import { childOf, parseRelation, type ChildRelation } from "./child-of.ts";

/** The child's relation, parsed; undefined for a subject that is not a child. */
export function childRelation(ctx: SubjectContext): ChildRelation | undefined {
  return parseRelation(relationOf(ctx.journal.entries, childOf.name));
}

/** The parent's journal as it is now. */
export function parentEntries(ctx: SubjectContext, rel: ChildRelation): Entry[] {
  return readJournal(ctx.paths, rel.parent);
}

/** How a sibling `<parent>-<id>` closed (`landed`, `abandoned`, …); undefined while open or not made. */
export function siblingClosed(ctx: SubjectContext, parent: string, id: string): string | undefined {
  return closedReason(readJournal(ctx.paths, `${parent}-${id}`));
}
