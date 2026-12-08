import { z } from "zod";
import { Duration, Expr, Json, Name } from "./common.ts";
import { KEYWORDS, Starts, type Keyword } from "./graph.ts";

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

/** `on:` names goals or `base`; one name or a list. */
const OnRef = z.union([Name, z.array(Name).min(1)]);

/** How many of the five keywords a goal entry names. */
export function keywordsOf(goal: Partial<Record<Keyword, unknown>>): Keyword[] {
  return KEYWORDS.filter((k) => goal[k] !== undefined);
}

/**
 * A goal entry in a policy file. It replaces a parent's goal whole, so it names exactly one keyword.
 * `commits`, `findings`, `files`, `skills` and `do` are `by:`-only; the loader refuses them elsewhere with its own
 * message (SPEC §4.1), as it does `with:` on a `by:` goal. `files` is `unknown` so the loader can refuse
 * "files: is not a list" in its own words (SPEC §4.2).
 */
export const PolicyGoal = z
  .strictObject({
    by: Name.optional(),
    check: Name.optional(),
    door: Name.optional(),
    observe: Name.optional(),
    approve: z.literal("owner").optional(),
    on: OnRef.optional(),
    needs: z.array(Name).optional(),
    rework: Name.optional(),
    if: Expr.optional(),
    with: z.record(z.string().min(1), Json).optional(),
    commits: z.boolean().optional(),
    findings: z.boolean().optional(),
    files: z.unknown().optional(),
    skills: z.array(z.string().min(1)).optional(),
    do: z.string().min(1).optional(),
  })
  .superRefine((g, ctx) => {
    if (keywordsOf(g).length !== 1) {
      ctx.addIssue({ code: "custom", message: `a goal needs exactly one of: ${KEYWORDS.join(" | ")}` });
    }
  });
export type PolicyGoal = z.infer<typeof PolicyGoal>;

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
