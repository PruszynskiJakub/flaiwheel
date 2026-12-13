import { z } from "zod";
import { Duration, Json, Name } from "./common.ts";
import { OWNER, Starts, VERBS, type Verb } from "./graph.ts";

// .flaiwheel/repo.yaml (SPEC §3)

/** The tracker and forge kinds repo.yaml accepts: the keys of the adapter registry (src/adapters/registry.ts). */
export const TRACKER_KINDS = ["local", "github"] as const;
export type TrackerKind = (typeof TRACKER_KINDS)[number];
export const FORGE_KINDS = ["local", "github"] as const;
export type ForgeKind = (typeof FORGE_KINDS)[number];

/** A GitHub repository as `gh --repo` takes it: `<owner>/<name>` (SPEC §3, ruling R10). */
export const GITHUB_REPO_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\/[A-Za-z0-9._-]+$/;
export const GithubRepo = z
  .string()
  .regex(GITHUB_REPO_RE, "must be <owner>/<name>")
  .refine((s) => !/\/\.\.?$/.test(s), "must be <owner>/<name>");

/** repo.yaml `tracker:` (SPEC §3): the local tracker's folder, or a GitHub repository (required). */
export const TrackerConfig = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("local"), dir: z.string().min(1).default("issues") }),
  z.strictObject({ kind: z.literal("github"), repo: GithubRepo }),
]);
export type TrackerConfig = z.infer<typeof TrackerConfig>;

/** repo.yaml `forge:` (SPEC §3): the local forge in the state, or a GitHub repository (required). */
export const ForgeConfig = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("local") }),
  z.strictObject({ kind: z.literal("github"), repo: GithubRepo }),
]);
export type ForgeConfig = z.infer<typeof ForgeConfig>;

/** The local tracker's folder (relative to the home); throws for another kind. */
export function localTrackerDir(tracker: TrackerConfig): string {
  if (tracker.kind !== "local") throw new Error(`the tracker is ${tracker.kind}, not local`);
  return tracker.dir;
}

// the unions' kinds are exactly the kind lists (a compile-time check)
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const kindsMatch: [Same<TrackerConfig["kind"], TrackerKind>, Same<ForgeConfig["kind"], ForgeKind>] = [true, true];
void kindsMatch;

/**
 * An executor definition (SPEC §3): a harness and an optional model. The harness name is checked against the harness
 * registry by the loader or at launch, not here, so the schema imports no adapter.
 */
export const ExecutorDef = z.strictObject({ harness: Name, model: z.string().min(1).optional() });
export type ExecutorDef = z.infer<typeof ExecutorDef>;

/** An entry under `executors:`: a definition, the name of another executor, or an ordered fallback list of names. */
export const ExecutorEntry = z.union([ExecutorDef, Name, z.array(Name).min(1)]);
export type ExecutorEntry = z.infer<typeof ExecutorEntry>;

export const RepoFile = z.strictObject({
  owner: z.string().min(1),
  base: z.string().min(1).default("main"),
  remote: z.string().min(1).default("origin"),
  tracker: TrackerConfig.default({ kind: "local", dir: "issues" }),
  forge: ForgeConfig.default({ kind: "local" }),
  /** Setup (ruling R19): run with `sh -c` from a tree's root in every tree flaiwheel prepares, before anything runs in it. */
  setup: z.string().min(1).optional(),
  checks: z.record(Name, z.string().min(1)).default({}),
  executors: z.record(Name, ExecutorEntry).default({}),
});
export type RepoFile = z.infer<typeof RepoFile>;

// Policies (SPEC §4.1)

export const Limits = z.strictObject({
  rework: z.number().int().min(0).optional(),
  time: Duration.optional(),
  wait: Duration.optional(),
});
export type Limits = z.infer<typeof Limits>;

/** `act:` and `wait-for:` take a flaiwheel word, `$open-pr`; a bare `open-pr` passes here so the loader can say "write $open-pr". */
const WordName = z.string().regex(/^\$?[a-z][a-z0-9-]*$/, "must be a flaiwheel word: $ and a lower-case kebab name");

/** One name or a list: `redo-when:` and `make:` both take either. Their values are checked by the loader, in its words. */
const OneOrList = z.union([z.string().min(1), z.array(z.string().min(1))]);

/** Which of the five verbs a goal entry names. */
export function verbsOf(goal: Partial<Record<Verb, unknown>>): Verb[] {
  return VERBS.filter((k) => goal[k] !== undefined);
}

/**
 * A goal entry in a policy file (SPEC §4.1): exactly one verb, then the fields that say how it is ordered, when it is
 * redone, who fixes it and how it is done. `make:` and `redo-when:` are left loose (a string or a list of strings) so
 * the loader refuses a bad value in its own words; `by:`, `skills:`, `do:` (AI goals) and `with:` (actions) are
 * refused elsewhere by the loader too.
 */
export const PolicyGoal = z
  .strictObject({
    make: OneOrList.optional(),
    by: Name.optional(),
    run: Name.optional(),
    act: WordName.optional(),
    "wait-for": WordName.optional(),
    ask: z.literal(OWNER, { error: `must be ${OWNER}: only the repo owner approves in v1` }).optional(),
    requires: z.array(Name).optional(),
    "redo-when": OneOrList.optional(),
    "if-fails": Name.optional(),
    skills: z.array(z.string().min(1)).optional(),
    do: z.string().min(1).optional(),
    with: z.record(z.string().min(1), Json).optional(),
    description: z.string().min(1).optional(),
  })
  .superRefine((g, ctx) => {
    if (verbsOf(g).length !== 1) {
      ctx.addIssue({ code: "custom", message: `a goal needs exactly one of: ${VERBS.join(" | ")}` });
    }
  });
export type PolicyGoal = z.infer<typeof PolicyGoal>;

/** A policy file (SPEC §4.1): one complete, flat policy. */
export const PolicyFile = z.strictObject({
  policy: Name,
  starts: Starts,
  goals: z.record(Name, PolicyGoal),
  done: z.array(Name).min(1),
  limits: Limits.optional(),
});
export type PolicyFile = z.infer<typeof PolicyFile>;
