import { z } from "zod";
import { FileName, Json, Name } from "./common.ts";

/** The five ways a goal is made true (SPEC §2, §4.1), in the grammar's order. */
export const KEYWORDS = ["by", "check", "door", "observe", "approve"] as const;
export type Keyword = (typeof KEYWORDS)[number];

/**
 * `starts:` (SPEC §4.1, §5): v1 has one entry, `issue`; its params are checked by that module, not here.
 * Any other entry name is an unknown key.
 */
export const Starts = z.strictObject({ issue: z.unknown() }).refine((s) => s.issue !== undefined, {
  message: "starts names the issue entry",
  path: ["issue"],
});
export type Starts = { issue: unknown };

/** What a `by:` goal delivers (SPEC §4.1, §5): commits or findings (not both), and/or files. */
export const Delivers = z.strictObject({
  commits: z.literal(true).optional(),
  findings: z.literal(true).optional(),
  files: z.array(FileName).min(1).optional(),
});
export type Delivers = z.infer<typeof Delivers>;

/**
 * One goal of the flat graph the loader produces and `issue.started` pins (SPEC §4.2).
 * `target` is what the keyword names: the `by:` executor name as written, the check name, the door, the observe entry,
 * or the approver (`owner`). `delivers`, `skills` and `do` are for `by:` goals only. `if` is always a list (AND).
 */
export const FlatGoal = z.strictObject({
  name: Name,
  keyword: z.enum(KEYWORDS),
  target: z.string().min(1),
  delivers: Delivers.optional(),
  skills: z.array(z.string().min(1)).optional(),
  do: z.string().min(1).optional(),
  /** Goal names or `base`. */
  on: z.array(Name),
  needs: z.array(Name),
  /** The goal planned when this one fails. */
  rework: Name.optional(),
  if: z.array(z.string().min(1)).min(1).optional(),
  with: z.record(z.string().min(1), Json).optional(),
  /** Where the goal entry was written: `built-in pr-delivery` or `.flaiwheel/policies/story.yaml`. */
  source: z.string().min(1),
  /** For an `approve` goal: the check and agent goals `on:` the same targets, which must hold first (SPEC §7.1). */
  peopleLast: z.array(Name).min(1).optional(),
});
export type FlatGoal = z.infer<typeof FlatGoal>;

/** The flattened policy. Goals are in graph order; limits are in milliseconds, and an absent limit is not enforced. */
export const FlatGraph = z.strictObject({
  policy: Name,
  /** The policy's `starts`, as written or inherited (SPEC §4.1); absent for a base. */
  starts: Starts.optional(),
  /** The policy-level `if`, a list (AND); only evaluated at start. */
  if: z.array(z.string().min(1)).min(1).optional(),
  /** The policy's ancestors through `extends`, nearest first; read by the `extends` condition and `policy explain`. */
  extends: z.array(Name),
  sources: z.array(z.string().min(1)),
  goals: z.array(FlatGoal).min(1),
  done: z.array(Name).min(1),
  limits: z.strictObject({
    rework: z.number().int().min(0).optional(),
    time: z.number().int().positive().optional(),
    wait: z.number().int().positive().optional(),
  }),
});
export type FlatGraph = z.infer<typeof FlatGraph>;
