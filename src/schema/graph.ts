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
});
export type FlatGoal = z.infer<typeof FlatGoal>;

export const FlatGraph = z.strictObject({
  policy: Name,
  sources: z.array(z.string().min(1)),
  overlays: z.array(z.string().min(1)),
  goals: z.array(FlatGoal).min(1),
  done: z.array(Name).min(1),
  limits: z.strictObject({
    rework: z.number().int().min(0),
    time: z.number().int().positive(),
    wait: z.number().int().positive(),
  }),
});
export type FlatGraph = z.infer<typeof FlatGraph>;
