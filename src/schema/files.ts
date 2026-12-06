import { z } from "zod";
import { HARNESS_TRAITS } from "../adapters/harness.ts";
import { CapabilityRef, Duration, Expr, Json, Name } from "./common.ts";

// .flaiwheel/repo.yaml (SPEC §3)

/** The tracker and forge kinds repo.yaml accepts: the keys of the adapter registry (src/adapters/registry.ts). */
export const TRACKER_KINDS = ["local"] as const;
export type TrackerKind = (typeof TRACKER_KINDS)[number];
export const FORGE_KINDS = ["local"] as const;
export type ForgeKind = (typeof FORGE_KINDS)[number];

export const RepoFile = z.strictObject({
  owner: z.string().min(1),
  base: z.string().min(1).default("main"),
  remote: z.string().min(1).default("origin"),
  tracker: z
    .strictObject({ kind: z.literal(TRACKER_KINDS), dir: z.string().min(1).default("issues") })
    .default({ kind: "local", dir: "issues" }),
  forge: z.strictObject({ kind: z.literal(FORGE_KINDS) }).default({ kind: "local" }),
  checks: z.record(Name, z.string().min(1)).default({}),
});
export type RepoFile = z.infer<typeof RepoFile>;

// .flaiwheel/crew.yaml (SPEC §3, §10.3)

/** The harnesses crew.yaml accepts, in registry order: the names of `HARNESS_TRAITS` (src/adapters/harness.ts). */
export const HARNESSES = HARNESS_TRAITS.map((t) => t.name) as HarnessNames<typeof HARNESS_TRAITS>;
type HarnessNames<T extends readonly { name: string }[]> = { -readonly [K in keyof T]: T[K]["name"] };
export const Harness = z.enum(HARNESSES);
export type HarnessName = (typeof HARNESSES)[number];

export const StaffLine = z.strictObject({
  harness: Harness,
  model: z.string().min(1).optional(),
  runner: z.string().min(1).optional(),
});
export type StaffLine = z.infer<typeof StaffLine>;

export const CrewFile = z.strictObject({
  staff: z.record(CapabilityRef, StaffLine),
  /** Experiment (capabilities-decomposed.md): a goal's own line, over its capability's: the executor staffs a goal. */
  goals: z.record(Name, StaffLine).optional(),
  apart: z.array(z.tuple([CapabilityRef, CapabilityRef])).default([]),
});
export type CrewFile = z.infer<typeof CrewFile>;

/** `~/.config/flaiwheel/crew.yaml`: harness and model per capability on one machine, nothing else. */
export const CrewOverrideFile = z.strictObject({
  staff: z.record(
    CapabilityRef,
    z.strictObject({ harness: Harness.optional(), model: z.string().min(1).optional() }),
  ),
});
export type CrewOverrideFile = z.infer<typeof CrewOverrideFile>;

// Policies (SPEC §4.1)

export const PRODUCER_KEYS = ["by", "run", "approve", "door", "observe"] as const;
export type ProducerKey = (typeof PRODUCER_KEYS)[number];

export const Limits = z.strictObject({
  rework: z.number().int().min(0).optional(),
  time: Duration.optional(),
  wait: Duration.optional(),
});
export type Limits = z.infer<typeof Limits>;

/** `on:` names goals or `base`; one name or a list. */
const OnRef = z.union([Name, z.array(Name).min(1)]);

/** Goal level: one producer word plus `on`, `needs`, `rework`, `if`, `with`. Nothing else. */
const goalShape = {
  by: CapabilityRef.optional(),
  run: Name.optional(),
  approve: z.literal("owner").optional(),
  door: Name.optional(),
  observe: Name.optional(),
  on: OnRef.optional(),
  needs: z.array(Name).optional(),
  rework: CapabilityRef.optional(),
  if: Expr.optional(),
  with: z.record(z.string().min(1), Json).optional(),
};

function producerCount(goal: Partial<Record<ProducerKey, unknown>>): number {
  return PRODUCER_KEYS.filter((k) => goal[k] !== undefined).length;
}

/** A goal in a policy file replaces a parent's goal whole, so it names exactly one producer. */
export const PolicyGoal = z.strictObject(goalShape).superRefine((g, ctx) => {
  if (producerCount(g) !== 1) {
    ctx.addIssue({ code: "custom", message: `a goal needs exactly one producer: ${PRODUCER_KEYS.join(" | ")}` });
  }
});
export type PolicyGoal = z.infer<typeof PolicyGoal>;

/** A goal in an overlay merges by name: it may name no producer (it tightens an existing goal) or one. */
export const OverlayGoal = z.strictObject(goalShape).superRefine((g, ctx) => {
  if (producerCount(g) > 1) {
    ctx.addIssue({ code: "custom", message: `a goal has at most one producer: ${PRODUCER_KEYS.join(" | ")}` });
  }
});
export type OverlayGoal = z.infer<typeof OverlayGoal>;

/** `starts:` names one trigger and its params; the trigger module checks the params. */
const Starts = z.record(Name, z.record(z.string().min(1), Json)).refine((s) => Object.keys(s).length === 1, {
  message: "starts names exactly one trigger",
});

export const PolicyFile = z.strictObject({
  policy: Name,
  extends: Name.optional(),
  without: z.array(Name).optional(),
  starts: Starts.optional(),
  if: Expr.optional(),
  goals: z.record(Name, PolicyGoal).optional(),
  done: z.array(Name).min(1).optional(),
  limits: Limits.optional(),
});
export type PolicyFile = z.infer<typeof PolicyFile>;

// .flaiwheel/team.yaml (SPEC §4.2)

export const Overlay = z.strictObject({
  if: Expr.optional(),
  goals: z.record(Name, OverlayGoal).optional(),
  limits: Limits.optional(),
});
export type Overlay = z.infer<typeof Overlay>;

export const TeamFile = z.strictObject({
  overlays: z.array(Overlay).default([]),
});
export type TeamFile = z.infer<typeof TeamFile>;
