import { z } from "zod";
import { FileName, Json, Name } from "./common.ts";

/** The five verbs, one per goal, saying who acts (SPEC §2, §4.1), in the grammar's order. */
export const VERBS = ["make", "run", "act", "wait-for", "ask"] as const;
export type Verb = (typeof VERBS)[number];

/** The kinds of goal (SPEC §2): an AI goal (`make:`), a check (`run:`), an action (`act:`), a wait (`wait-for:`), an approval (`ask:`). */
export const GOAL_KINDS = ["ai", "check", "action", "wait", "approval"] as const;
export type GoalKind = (typeof GOAL_KINDS)[number];

/** The kind of goal each verb makes. */
export const KIND_OF_VERB: Readonly<Record<Verb, GoalKind>> = { make: "ai", run: "check", act: "action", "wait-for": "wait", ask: "approval" };
/** The verb of each kind of goal. */
export const VERB_OF_KIND: Readonly<Record<GoalKind, Verb>> = { ai: "make", check: "run", action: "act", wait: "wait-for", approval: "ask" };

/** What `make:` may name besides file names: the commits in the worktree, or `findings.json`. */
export const MAKE_CODE = "$code";
export const MAKE_FINDINGS = "$findings";
/** The one approver (`ask:`) and the `starts` assignee that means the repo owner. */
export const OWNER = "$owner";

/** The flaiwheel words `redo-when:` takes besides goal names (SPEC §5): the diff, the tree, the base, the head commit. */
export const REDO_TOKENS = ["$change", "$files", "$main", "$branch"] as const;
export type RedoToken = (typeof REDO_TOKENS)[number];

/** One thing an AI goal hands back: `$code`, `$findings` or a plain file name. */
export const MakeItem = z.union([z.literal(MAKE_CODE), z.literal(MAKE_FINDINGS), FileName]);
export type MakeItem = z.infer<typeof MakeItem>;

/** One `redo-when:` entry: a flaiwheel word or a goal name. */
export const RedoRef = z.union([z.enum(REDO_TOKENS), Name]);

/**
 * `starts:` (SPEC §4.1, §5): v1 has one entry, `issue`; its params are checked by that module, not here.
 * Any other entry name is an unknown key.
 */
export const Starts = z.strictObject({ issue: z.unknown() }).refine((s) => s.issue !== undefined, {
  message: "starts names the issue entry",
  path: ["issue"],
});
export type Starts = { issue: unknown };

/**
 * One goal of the flat graph the loader produces and `issue.started` pins (SPEC §4.2).
 * `target` is what the verb names: the `by:` executor name as written (an AI goal), the check, the action, the wait,
 * or the approver (`$owner`). `make`, `skills` and `do` are for AI goals only, `with` for actions only.
 * `redoWhen` is the effective list: the verb's default filled in where the policy left it out.
 */
export const FlatGoal = z.strictObject({
  name: Name,
  kind: z.enum(GOAL_KINDS),
  target: z.string().min(1),
  make: z.array(MakeItem).min(1).optional(),
  /** The goals that must hold first: the only order. */
  requires: z.array(Name),
  /** When the goal stops counting: flaiwheel words and goal names. */
  redoWhen: z.array(RedoRef),
  /** The goal planned when this one fails. */
  ifFails: Name.optional(),
  skills: z.array(z.string().min(1)).optional(),
  do: z.string().min(1).optional(),
  with: z.record(z.string().min(1), Json).optional(),
  /** What the goal means, for people. */
  description: z.string().min(1).optional(),
  /** For an approval: the check and AI goals redone on the same things, which must hold first (SPEC §7.1). */
  peopleLast: z.array(Name).min(1).optional(),
});
export type FlatGoal = z.infer<typeof FlatGoal>;

/** The flattened policy. Goals are in graph order; limits are in milliseconds, and an absent limit is not enforced. */
export const FlatGraph = z.strictObject({
  policy: Name,
  starts: Starts,
  /** The file it was read from: `built-in story` or `.flaiwheel/policies/story.yaml`. */
  source: z.string().min(1),
  goals: z.array(FlatGoal).min(1),
  done: z.array(Name).min(1),
  limits: z.strictObject({
    rework: z.number().int().min(0).optional(),
    time: z.number().int().positive().optional(),
    wait: z.number().int().positive().optional(),
  }),
});
export type FlatGraph = z.infer<typeof FlatGraph>;
