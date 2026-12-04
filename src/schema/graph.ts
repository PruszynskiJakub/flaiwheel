import { z } from "zod";
import { CapabilityRef, Json, Name } from "./common.ts";
import { PRODUCER_KEYS } from "./files.ts";

/**
 * The flat goal graph the loader produces and `subject.started` pins (SPEC §4.2).
 * Goals are in graph order. Limits are in milliseconds. `if` is always a list (AND).
 */
export const FlatGoal = z.strictObject({
  name: Name,
  producer: z.strictObject({ kind: z.enum(PRODUCER_KEYS), name: z.string().min(1) }),
  on: z.array(Name),
  needs: z.array(Name),
  rework: CapabilityRef.optional(),
  if: z.array(z.string().min(1)).optional(),
  with: z.record(z.string().min(1), Json).optional(),
  source: z.array(z.string().min(1)).min(1),
  /** For an `approve` goal: the check and agent goals `on:` the same targets, which must hold first (SPEC §7.1). */
  peopleLast: z.array(Name).min(1).optional(),
});
export type FlatGoal = z.infer<typeof FlatGoal>;

export const FlatGraph = z.strictObject({
  policy: Name,
  /** The policy's trigger and params, as written (SPEC §4.1); absent for a pinned base. */
  starts: z.record(Name, Json).optional(),
  /** The policy-level `if`, a list (AND); only evaluated at start. */
  if: z.array(z.string().min(1)).min(1).optional(),
  /** The policy's ancestors through `extends`, nearest first; read by the `extends` predicate. */
  extends: z.array(Name).optional(),
  sources: z.array(z.string().min(1)),
  overlays: z.array(z.string().min(1)),
  goals: z.array(FlatGoal).min(1),
  done: z.array(Name).min(1),
  /** An absent limit is not enforced (the spec gives no defaults; triage has no `wait`). */
  limits: z.strictObject({
    rework: z.number().int().min(0).optional(),
    time: z.number().int().positive().optional(),
    wait: z.number().int().positive().optional(),
  }),
});
export type FlatGraph = z.infer<typeof FlatGraph>;
