/**
 * The fixed interfaces of vocabulary modules (SPEC §5). Pure declarations: door effects and the reads of the world
 * that do IO live in `*.io.ts` halves (src/vocab/context.io.ts holds their contracts).
 */
import type { z } from "zod";
import type { FlatGoal, Json } from "../schema/index.ts";

/** What a goal makes (SPEC §5, Versions). */
export type Makes = "code" | "text" | "decision" | "receipt" | "value";

/**
 * Which version of an `on:` target a goal records (SPEC §5, "Records its `on:` at"): the code's `diff` or `tree`, a
 * text's `hash`, or `whole`: the target's version as it is (a decision's entry, a receipt).
 */
export type View = "diff" | "tree" | "hash" | "whole";

/** What every keyword and delivered module declares about versions (SPEC §5, Versions). */
export interface VersionRules {
  /** What it makes. */
  makes: Makes;
  /** For each kind it may be `on:`, the version it records. A kind not listed can't be an `on:` target of it. */
  reads: Partial<Record<Makes, View>>;
  /** Whether it may be `on: base`. */
  readsBase?: boolean;
  /** Versions it records without a policy edge (SPEC §5, door versions without `on:`): the branch tree or head commit. */
  implied?: readonly ("tree" | "head")[];
}

// ---------------------------------------------------------------------------------------------------------------
// What an agent goal delivers (SPEC §5, §10.1)

/** One problem `end ok` refuses: `refused: end ok: <path> <problem>; expected <expected>` (SPEC §10.1). */
export interface DeliveredProblem {
  /** The delivered file's name in `$FLAIWHEEL_OUT`. */
  file: string;
  problem: string;
  /** The shape, as SPEC §5's table writes it. */
  expected: string;
}

/** What the text views see of an evidence entry. */
export interface EvidenceView {
  ok: boolean;
  version: Readonly<Record<string, string>>;
  detail: Readonly<Record<string, Json>>;
}

/** A goal's evidence as a delivered module's rule decides it (SPEC §7.4). */
export interface EvidenceRule {
  ok: boolean;
  version: Record<string, string>;
  detail: Record<string, Json>;
}

/** The three keys a `by:` goal delivers by: `commits: true`, `findings: true`, `files: [names]`. */
export type DeliveredKey = "commits" | "findings" | "files";

export interface DeliveredModule extends VersionRules {
  key: DeliveredKey;
  /** The names it delivers in `$FLAIWHEEL_OUT`, in order. */
  files(goal: FlatGoal): string[];
  /** Its lines under the brief's Outputs (SPEC §10.2), one per file. */
  outputLines(goal: FlatGoal): string[];
  /** Its first How to end line (SPEC §10.2 section 6); also the Stop hook's reason (SPEC §10.6). */
  howToEnd(goal: FlatGoal, checksOnCode: readonly string[]): string;
  /** What `end ok` refuses, given each named file's bytes (undefined: missing). Pure. */
  check(goal: FlatGoal, files: Readonly<Record<string, Uint8Array | undefined>>, ctx: { openFids: ReadonlySet<string> }): DeliveredProblem[];
  /** What follows `<goal> ok|failed · ` on its evidence's journal line. Pure. */
  evidenceText(ev: EvidenceView): string;
  /** The calling run's part, as `why` ends with it. Pure. */
  yourPart(goal: FlatGoal, checksOnCode: readonly string[]): string;
}

// ---------------------------------------------------------------------------------------------------------------
// Doors (SPEC §8)

export interface DoorModule extends VersionRules {
  name: string;
  /** Schema of `with:`; strict, so an unknown key is refused at load. */
  params: z.ZodType<Record<string, unknown>>;
  /** What the effect does (SPEC §8). */
  effect: string;
  /** What the replay check looks for (SPEC §8). */
  replay: string;
  /** A door that touches the worktree waits while a run is live (SPEC §7.3). */
  touchesWorktree: boolean;
  /**
   * The key of its `door.finished` versions that is its receipt (SPEC §5): `open-pr` the head commit it pushed,
   * `update-branch` the base it merged. Absent: the `door.finished` entry itself.
   */
  receiptVersion?: "head" | "base";
  /**
   * What takes its effect back (SPEC §5, §7.4): declared by a door whose effect must not stand once its goal stops
   * holding (mark-ready: the PR back to draft). The kernel crosses it under its own key, `<issue>/<goal>/undo-<n>`,
   * when the door's last crossing was ok and not undone and its goal is no longer holding; the IO half's `undo` does
   * it. Absent: the effect stands.
   */
  undo?: { effect: string; replay: string };
  /** How `why` says flaiwheel crosses it (`opens it`); absent: `crosses it`. */
  verb?: string;
  /**
   * How `status` shows it held, from its `door.finished`; undefined: the result's summary, else `done`.
   * Pure: what it needs of the world comes through `held`.
   */
  describe?(held: DoorHeld): string | undefined;
}

/** What a door's `describe` sees of its held `door.finished`, and lookups the caller answers. */
export interface DoorHeld {
  result: Record<string, unknown>;
  /** Absent when the held entry is not a `door.finished`. */
  versions: Readonly<Record<string, string>> | undefined;
  /** The issue's base branch name. */
  base(): string;
  /** Whether PR `n` is a draft, as the forge says now; undefined if it has no such PR. */
  prDraft(n: number): boolean | undefined;
}

// ---------------------------------------------------------------------------------------------------------------
// observe (SPEC §5)

export type ObservedState = "holds" | "failed" | "pending";

export interface ObserveModule extends VersionRules {
  name: string;
  /** The name written in its `observed` entries (`observed.name`). */
  watch: string;
  /** How `explain` lists it under wakes. */
  wake: string;
  /** Schema of the observed value. */
  value: z.ZodType;
  /** How a value maps to a goal state. Pure. */
  state(value: unknown): ObservedState;
  /** One line for a value, for failure texts and wait escalations: `1 open: c1`, `PR #1 not merged`. Pure. */
  describe(key: string, value: unknown): string;
}

// ---------------------------------------------------------------------------------------------------------------
// starts (SPEC §4.1, §5)

/** What a `starts` entry sees of a tracker issue. */
export interface StartsIssue {
  number: number;
  title: string;
  labels: string[];
  assignee: string | null;
}

export interface MatchReason {
  matched: boolean;
  reason: string;
}

export interface StartsModule {
  name: string;
  /** Schema of its params; strict. */
  params: z.ZodType<Record<string, unknown>>;
  /** How `explain` lists what it watches under wakes. */
  wake: string;
  /** The issue id it starts (SPEC §2: `issue-<n>`). */
  issueId(issue: StartsIssue): string;
  /** Whether params (already parsed) match an issue; `owner` is the repo owner. */
  matches(params: Record<string, unknown>, issue: StartsIssue, owner: string): boolean;
  /** `matches`, with why (for `policy match`). */
  explainMatch(params: Record<string, unknown>, issue: StartsIssue, owner: string): MatchReason;
  /** Higher wins when several policies match (SPEC §4.2: more labels beats fewer). */
  specificity(params: Record<string, unknown>): number;
  /** Whether some issue could match both param sets. */
  overlaps(a: Record<string, unknown>, b: Record<string, unknown>): boolean;
  /** One line for `explain`, `match` and `check`. */
  describe(params: Record<string, unknown>): string;
}

// ---------------------------------------------------------------------------------------------------------------
// if conditions (SPEC §4.1, §5)

/** What conditions read. An absent field is unknown. */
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
  /** Static conditions depend only on the policy, so the loader can decide them. */
  static: boolean;
  /** Pure. `undefined` when the inputs it needs are unknown. */
  eval(args: readonly string[], inputs: PredicateInputs): boolean | number | undefined;
}
