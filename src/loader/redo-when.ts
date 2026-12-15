/**
 * What `redo-when:` may name for each verb (SPEC §5): which flaiwheel words, which goals, and the default when the
 * verb allows one answer. Pure. A goal named in `redo-when:` is recorded at its own version (a file goal's text hash,
 * an approval's decided entry, a findings goal's evidence, an action's receipt); `$change` is the code's diff id,
 * `$files` its tree, `$main` the base sha and `$branch` the branch head commit.
 *
 * Each rule is its vocabulary module's declaration (an action's `redoWhen`, a delivered module's, the check's, the
 * approval's, the waits'): a new entry brings its own rule.
 */
import type { FlatGoal, MakeItem, RedoToken } from "../schema/index.ts";
import { REDO_TOKENS, VERB_OF_KIND } from "../schema/index.ts";
import { ACTIONS } from "../vocab/actions/index.ts";
import { APPROVAL_REDO } from "../vocab/approval.ts";
import { CHECK_REDO } from "../vocab/check.ts";
import { primaryOf } from "../vocab/delivered/index.ts";
import { ALL_SORTS, type GoalSort, type RedoRule } from "../vocab/types.ts";
import { WAIT_REDO } from "../vocab/waits/index.ts";

export { ALL_SORTS, type GoalSort, type RedoRule };

/** An action whose module declares no rule (none in v1) takes goal names only, as `mark-ready` does. */
const ACT_GOALS: RedoRule = { tokens: [], goals: ALL_SORTS, allowed: "goal names only, or nothing" };

type GoalShape = Pick<FlatGoal, "kind" | "target"> & { make?: readonly MakeItem[] | undefined };

/** What a goal is, as a `redo-when:` target. */
export function sortOf(g: GoalShape): GoalSort {
  if (g.kind !== "ai") return g.kind;
  const key = primaryOf({ make: g.make ? [...g.make] : undefined }).key;
  return key === "$code" ? "code" : key === "$findings" ? "findings" : "files";
}

/** The rule of a goal's verb. */
export function redoRuleOf(g: GoalShape): RedoRule {
  switch (g.kind) {
    case "check":
      return CHECK_REDO;
    case "wait":
      return WAIT_REDO;
    case "approval":
      return APPROVAL_REDO;
    case "action":
      return ACTIONS[g.target]?.redoWhen ?? ACT_GOALS;
    case "ai":
      return primaryOf({ make: g.make ? [...g.make] : undefined }).redoWhen;
  }
}

/** The effective `redo-when:`: as written, else the verb's default, else nothing. */
export function effectiveRedoWhen(g: GoalShape & { redoWhen?: readonly string[] | undefined }): string[] {
  return [...(g.redoWhen ?? redoRuleOf(g).default ?? [])];
}

export function isRedoToken(x: string): x is RedoToken {
  return (REDO_TOKENS as readonly string[]).includes(x);
}

/** How a goal reads in a message and in `policy explain`, as written: `make $code by coder`, `run tests`, `act $open-pr`, `ask $owner`. */
export function verbText(g: GoalShape): string {
  if (g.kind === "ai") return `make ${(g.make ?? []).join(", ")} by ${g.target}`;
  if (g.kind === "action" || g.kind === "wait") return `${VERB_OF_KIND[g.kind]} $${g.target}`;
  return `${VERB_OF_KIND[g.kind]} ${g.target}`;
}

/** A sort in words: `a goal that makes files`, `an approval`. */
export function sortText(s: GoalSort): string {
  switch (s) {
    case "code":
      return "an AI goal that makes $code";
    case "findings":
      return "an AI goal that makes $findings";
    case "files":
      return "a goal that makes files";
    case "check":
      return "a check";
    case "action":
      return "an action";
    case "wait":
      return "a wait";
    case "approval":
      return "an approval";
  }
}
