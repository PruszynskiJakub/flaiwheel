/**
 * The fixed interfaces of vocabulary modules (SPEC §5). Pure declarations: effects and sensors
 * that do IO live in `*.io.ts` halves, added in later chunks.
 */
import type { z } from "zod";
import type { Capability, Json, Versions } from "../schema/common.ts";
import type { GrantNeeds, Grants } from "./grants.ts";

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

/** A folder a run reads besides its cwd, named by a word the harness resolves to a real path (SPEC §10.3). */
export type FolderWord = "snapshot" | "inputs" | "plugin" | "run" | "subject";

/**
 * A capability's tool policy, as data (SPEC §5, §10.3; NOTES, Rulings 2026-12-05, D9): what its run may use, never a
 * parse of shell text. The harness maps each field to its own flags; the doors list (./capabilities/policy.ts) is
 * denied on top of `deny` whatever a module says.
 */
export interface ToolPolicy {
  /** No user, project or local settings: no repo `CLAUDE.md`, hooks or skills. */
  restricted: boolean;
  /** `default`: a call neither allowed nor denied runs only if it is read-only, else it is refused; `bypass`: all not denied runs. */
  mode: "default" | "bypass";
  /** The only built-in tools there are; absent: the harness's default set. */
  tools?: readonly string[];
  /** Permission rules that run without asking. */
  allow: readonly string[];
  /** Permission rules refused outright (the doors list is added by the harness). */
  deny: readonly string[];
  /** Folders besides the cwd it reads; for a run with write tools each is also denied to them. */
  reads: readonly FolderWord[];
  /** Whether the repo's check commands are allowed (where the run reads the repo). */
  checks: boolean;
  /**
   * Experiment: the only paths in its cwd its write tools may touch (globs relative to the cwd), each allowed as a path
   * rule by the harness; absent: wherever its tools reach. Only for a run outside bypass.
   */
  writes?: readonly string[];
}

export interface CapabilityModule extends ProducerRules {
  name: Capability;
  /** What a run of it may do (experiment: capabilities-decomposed.md); the fields below marked derived follow from it. */
  grants: Grants;
  /** What its product needs of the grants (I5, I7). */
  needs: GrantNeeds;
  /**
   * Its product's params from a goal's `with:` (experiment): the fields they change. Absent: it takes none beyond
   * `skills`, `do` and `may`. Pure; called with `{}` for the defaults.
   */
  shape?(params: Readonly<Record<string, Json>>): Partial<CapabilityDecl>;
  /** A text product's files in the subject folder, hashed together in this order (writer; default `spec.md`). */
  textFiles?: readonly string[];
  /** The end check `end ok` must pass, by name (`slices`); absent: none. */
  endCheck?: string;
  /** A decision's allowed values (decider: `flaiwheel outcome <value>`). */
  choices?: readonly string[];
  /** Derived: what a run of it may change (SPEC §10.1). */
  mayChange: string;
  /** Derived. */
  runner: Runner;
  /** Derived: a read-only snapshot of the repo at the base it reads besides its runner (SPEC §10.1, R3: the writer). */
  readsRepoAt?: "base";
  /** Derived: read-only is a guarantee the harness and the runner must both give. */
  readOnly: boolean;
  /** The ids its product is made of. */
  productIds: readonly string[];
  /** What a run of it ends with (SPEC §10.1). */
  endsWith: string;
  /** Schema of `with:` on its goals: `{ skills, do }` (SPEC §5, §10.6). */
  params: z.ZodType<Record<string, unknown>>;
  /** The skill a goal of it follows when its `with:` names none (SPEC §10.6). */
  defaultSkill: string;
  /** Derived: what its run may use, mapped by the harness to its flags (SPEC §10.3). */
  toolPolicy: ToolPolicy;
  /** Its row of SPEC §7.4's evidence table: the attested evidence for a run of it that ended ok. Pure. */
  evidence(run: RunEnded): EvidenceRule;
  /** What follows `<goal> ok|failed · ` on its evidence's journal line (`flaiwheel tick`, `journal`). Pure. */
  evidenceText(ev: EvidenceView): string;
  /** What follows `<capability> <run> · ` when `status` shows its goal held; `ev` absent when the held entry is none. Pure. */
  heldText(ev: EvidenceView | undefined, now: { branch(): BranchView | undefined }): string;
  /**
   * When `status` shows its goal failed: the parts after `<capability> <run>` and what failed, given the failure's
   * text. Absent: no parts, the text as is. Pure.
   */
  failedText?(ev: EvidenceView | undefined, text: string): { at: string[]; what: string };
  /** The calling run's part, as `why` ends with it; `checks` are the checks the policy runs on code. Pure. */
  yourPart(checks: readonly string[]): string;
  /**
   * The default skill of a `<capability>/<part>` ref is this prefix and the part (SPEC §3: `judge/<area>` →
   * `review-<area>`; `writer/slice` → `flaiwheel-slice`, fan-out experiment).
   */
  refSkillPrefix: string;
  /**
   * Its run raises and resolves findings (SPEC §11): its brief lists the open findings first, its failure is its open
   * findings (rework.md lists them as findings, not as a failure), and they are its to judge, not causes sent back to it.
   */
  raisesFindings: boolean;
  /** Derived: whether `flaiwheel check <name>` is among its commands (SPEC §10.5): not for a run that reads no repo. */
  checkCommand: boolean;
  /** Its own commands, as the brief's command line spells them (SPEC §11), after the shared ones. */
  ownCommands: readonly string[];
  /** The brief's numbered reading order after the shared files (SPEC §10.2 section 1). Pure. */
  readingOrder(v: { spec: string; hasSpec: boolean }): readonly ReadingItem[];
  /** The brief's How to end lines that finish its work (SPEC §10.2 section 5). Pure. */
  finishLines(v: FinishView): string[];
  /** How a run of it ends, as the Stop hook's one-line reason says it before `, then flaiwheel end ok` (SPEC §10.8). Pure. */
  stopHow(checks: readonly string[]): string;
}

/** One numbered line of a brief's reading order. */
export interface ReadingItem {
  /** The input file it names, or the spec's path. */
  file: string;
  line: string;
  /** Other input files the line stands for: the brief's More line leaves them out. */
  covers?: readonly string[];
}

/** What a capability's How to end lines are made from. */
export interface FinishView {
  /** The subject's spec.md path. */
  spec: string;
  /** Its text product's file names (spec.md alone, or an end check's files), and their paths next to the spec. */
  textFiles: readonly string[];
  textPaths: readonly string[];
  /** The checks on the code. */
  checks: readonly string[];
  /** The subject's story branch. */
  branch: string;
  /** The handoff sections besides `proof`. */
  otherSections: readonly string[];
}

/** The subject's branch as last observed: its diff (null before a commit) and tree. */
export interface BranchView {
  diff: string | null;
  tree: string;
}

/** What a capability's evidence rule sees of a run that ended ok; the kernel answers the lookups from the journal. */
export interface RunEnded {
  /** The versions the evidence is at. */
  versions: Versions;
  /** The subject's branch as last observed; undefined if never. */
  branch(): BranchView | undefined;
  /** The blocking findings open when the run ended. */
  openBlocking(): string[];
  /** The outcome the run recorded, if any. */
  outcome(): string | undefined;
}

/** A run's attested evidence as its rule decides it. `fill: "text"`: the runtime hashes the text into `product.text`. */
export interface EvidenceRule {
  ok: boolean;
  product: Record<string, string>;
  detail: Record<string, Json>;
  fill?: "text";
}

/** What the text views see of an evidence entry. */
export interface EvidenceView {
  ok: boolean;
  product: Readonly<Record<string, string>>;
  detail: Readonly<Record<string, Json>>;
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
  /**
   * The key of its `door.finished` versions that is its receipt id (SPEC §5, products): `open-pr` the head commit
   * it pushed, `update-branch` the base it merged. Absent: the `door.finished` entry id.
   */
  receiptVersion?: "head" | "base";
  /** How `why` says flaiwheel crosses it (`opens it`); absent: `crosses it`. */
  verb?: string;
  /**
   * How `status` shows it held (SPEC §11), from its `door.finished`; undefined: the result's summary, else `done`.
   * Pure: what it needs of the world comes through `held`.
   */
  describe?(held: DoorHeld): string | undefined;
}

/** What a door's `describe` sees of its held `door.finished`, and lookups the caller answers. */
export interface DoorHeld {
  result: Record<string, unknown>;
  /** Absent when the held entry is not a `door.finished`. */
  versions: Readonly<Record<string, string>> | undefined;
  /** The subject's base branch name. */
  base(): string;
  /** Whether PR `n` is a draft, as the forge says now; undefined if it has no such PR. */
  prDraft(n: number): boolean | undefined;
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
  /**
   * It waits on flaiwheel's own subjects, not on the world: a wait on it never counts against `limits.wait`
   * (each subject it waits on has its own limits; fanout-goals §4.6).
   */
  waitsOnSubjects?: boolean;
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
  /**
   * The subject id it starts. `relation` is the value of the subject's relation entry (its first journal entry,
   * `observed` with this trigger's name as sensor), for a trigger that starts subjects from another subject.
   */
  subjectId(issue: TriggerIssue, relation?: unknown): string;
  /**
   * The branch the subject's work is based on: `on: base`, open-pr, update-branch and the builder's worktree read it
   * (fanout-goals §4.4). `relation` as for `subjectId`; `config.base` is the repo's base.
   */
  base(params: Record<string, unknown>, relation: unknown, config: { base: string }): string;
  /** The subject this one was started from, read from its relation; absent for a trigger with none. */
  parentOf?(relation: unknown): string | undefined;
  /** The end rule: how the subject ends once its parent closed with `reason`; undefined: it goes on. */
  endsWhen?(parentClosedReason: string): "abandoned" | undefined;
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

/** The fields a capability module derives from its grants. */
export type DerivedFields = "mayChange" | "runner" | "readsRepoAt" | "readOnly" | "toolPolicy" | "checkCommand";
/** A capability module as its file declares it: everything but the derived fields. */
export type CapabilityDecl = Omit<CapabilityModule, DerivedFields>;
