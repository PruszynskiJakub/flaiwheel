/**
 * What each keyword makes, and at which version of an `on:` target it is recorded (SPEC §5, Versions). Pure.
 * `by:` goals by what they deliver (src/vocab/delivered), doors and observe entries by their module's declaration,
 * checks and approvals by the table below.
 */
import type { FlatGoal } from "../schema/index.ts";
import { makesOf as deliveredMakes } from "../vocab/delivered/index.ts";
import { DOORS } from "../vocab/doors/index.ts";
import { OBSERVATIONS } from "../vocab/observations/index.ts";
import type { Makes, View } from "../vocab/types.ts";

export type { Makes, View };

/** The version an `on:` target is recorded at: a View of a goal, or `base`. */
export type RecordedAt = View | "base";

/** The versions a door records with no policy edge (SPEC §5, "Door versions without `on:`"). */
export type Implied = "head" | "tree";

type GoalShape = Pick<FlatGoal, "keyword" | "target" | "delivers">;

interface Rules {
  makes: Makes;
  reads: Partial<Record<Makes, View>>;
  readsBase: boolean;
  implied: readonly Implied[];
}

/** A `commits: true` goal records each target's own version (SPEC §5). */
const COMMITS_READS: Partial<Record<Makes, View>> = { code: "whole", text: "hash", decision: "whole", receipt: "whole", value: "whole" };
/** A `files:`-only or `findings: true` goal records the code's diff. */
const DIFF_READS: Partial<Record<Makes, View>> = { code: "diff" };

/** The rules of a goal, or null when its door or observe entry is not in the vocabulary. */
export function rulesOf(goal: GoalShape): Rules | null {
  switch (goal.keyword) {
    case "by": {
      const makes = deliveredMakes(goal as FlatGoal);
      return { makes, reads: makes === "code" ? COMMITS_READS : DIFF_READS, readsBase: false, implied: [] };
    }
    case "check":
      return { makes: "decision", reads: { code: "tree" }, readsBase: false, implied: [] };
    case "approve":
      return { makes: "decision", reads: { code: "diff", text: "hash" }, readsBase: false, implied: [] };
    case "door":
    case "observe": {
      const m = goal.keyword === "door" ? DOORS[goal.target] : OBSERVATIONS[goal.target];
      if (!m) return null;
      return { makes: m.makes, reads: m.reads, readsBase: m.readsBase === true, implied: m.implied ?? [] };
    }
  }
}

/** What a goal makes; null for an unknown door or observe entry. */
export function makesOf(goal: GoalShape): Makes | null {
  return rulesOf(goal)?.makes ?? null;
}

/** The version `goal` records its `on:` target at, or null when it can't be `on:` that target (or either is unknown). */
export function recordedAt(goal: GoalShape, target: GoalShape | "base"): RecordedAt | null {
  const rules = rulesOf(goal);
  if (!rules) return null;
  if (target === "base") return rules.readsBase ? "base" : null;
  const makes = makesOf(target);
  return makes === null ? null : (rules.reads[makes] ?? null);
}

/** The versions a goal records with no `on:` edge (only doors have any). */
export function impliedOf(goal: GoalShape): readonly Implied[] {
  return rulesOf(goal)?.implied ?? [];
}
