/**
 * The fixed interfaces of vocabulary modules (SPEC §5). Pure declarations: effects and sensors
 * that do IO live in `*.io.ts` halves, added in later chunks.
 */
import type { z } from "zod";
import type { Capability } from "../schema/common.ts";

/** What a producer makes (SPEC §5, products and views). */
export type ProductKind = "code" | "text" | "decision" | "receipt" | "fact";

/**
 * Which part of an `on:` target's product a consumer vouches for.
 * `diff`, `tree`, `hash` are the views `explain` shows; `whole` is the target's product id as is.
 */
export type View = "diff" | "tree" | "hash" | "whole";

/** Rules every producer declares, whatever its kind. */
export interface ProducerRules {
  /** The product kind it makes. */
  product: ProductKind;
  /** For each product kind it may be `on:`, the view it reads. A kind not listed can't be consumed. */
  reads: Partial<Record<ProductKind, View>>;
  /** Whether it may be `on: base`. */
  readsBase?: boolean;
  /** Implied versions it records without a policy edge (SPEC §5): the branch tree, or its head commit. */
  implied?: readonly ("tree" | "head")[];
}

export type Runner = "worktree" | "snapshot" | "subject-folder";

export interface CapabilityModule extends ProducerRules {
  name: Capability;
  /** What a run of it may change (SPEC §10.1). */
  mayChange: string;
  runner: Runner;
  /** A read-only snapshot of the repo at the base it reads besides its runner (SPEC §10.1, R3: the writer). */
  readsRepoAt?: "base";
  /** Read-only is a guarantee the harness and the runner must both give. */
  readOnly: boolean;
  /** The ids its product is made of. */
  productIds: readonly string[];
  /** What a run of it ends with (SPEC §10.1). */
  endsWith: string;
  /** Schema of `with:` on its goals: `{ skills, do }` (SPEC §5, §10.6). */
  params: z.ZodType<Record<string, unknown>>;
  /** The skill a goal of it follows when its `with:` names none (SPEC §10.6). */
  defaultSkill: string;
}

export interface DoorModule extends ProducerRules {
  name: string;
  /** Schema of `with:`; strict, so an unknown key is refused at load. */
  params: z.ZodType<Record<string, unknown>>;
  /** What the effect does (SPEC §8). */
  effect: string;
  /** What the replay check looks for (SPEC §8). */
  replay: string;
  /** A door that touches the worktree waits while a run is live (SPEC §7.3). */
  touchesWorktree: boolean;
}

export type ObservedState = "holds" | "failed" | "pending";

export interface ObservationModule extends ProducerRules {
  name: string;
  /** The sensor name written in `observed` entries. */
  sensor: string;
  /** How `explain` lists it under wakes. */
  wake: string;
  /** Schema of the observed value. */
  value: z.ZodType;
  /** How a value maps to a goal state. Pure. */
  state(value: unknown): ObservedState;
  /** One line for a value, for failure texts and wait escalations: `1 open: c1`, `PR #1 not merged`. Pure. */
  describe(key: string, value: unknown): string;
}

/** What a trigger sees of an issue. */
export interface TriggerIssue {
  number: number;
  title: string;
  labels: string[];
  assignee: string | null;
}

export interface MatchReason {
  matched: boolean;
  reason: string;
}

export interface TriggerModule {
  name: string;
  /** Schema of the `starts:` params. */
  params: z.ZodType<Record<string, unknown>>;
  /** How `explain` lists its sensor under wakes. */
  wake: string;
  /** The subject id it starts. */
  subjectId(issue: TriggerIssue): string;
  /** Whether params (already parsed) match an issue; `owner` is the repo owner. */
  matches(params: Record<string, unknown>, issue: TriggerIssue, owner: string): MatchReason;
  /** Higher wins when several policies match (SPEC §4.2: more labels beats fewer). */
  specificity(params: Record<string, unknown>): number;
  /** Whether some issue could match both param sets. */
  overlaps(a: Record<string, unknown>, b: Record<string, unknown>): boolean;
  /** One line for `explain`, `match` and `check`. */
  describe(params: Record<string, unknown>): string;
}

/** What predicates read. An absent field is unknown. */
export interface PredicateInputs {
  paths?: readonly string[];
  labels?: readonly string[];
  size?: number;
  policy?: string;
  /** The policy's ancestors, nearest first. */
  extends?: readonly string[];
}

export interface PredicateModule {
  name: string;
  /** `bool` is an atom; `number` is only used as `atom <cmp> number`. */
  type: "bool" | "number";
  args: { min: number; max: number };
  /** Static predicates depend only on the policy, so the loader can decide them. */
  static: boolean;
  /** Pure. `undefined` when the inputs it needs are unknown. */
  eval(args: readonly string[], inputs: PredicateInputs): boolean | number | undefined;
}
