/**
 * What every capability takes in `with:` (SPEC §4.1, §5, §10.6): the skills its run follows and orientation text for
 * the goal. Pure. The method itself is in the skills (src/skills), not here.
 */
import { z } from "zod";
import { Name } from "../../schema/common.ts";

const unique = (what: string) => (xs: readonly string[]) => new Set(xs).size === xs.length || false;

/**
 * Experiment (capabilities-decomposed.md): `with: { may }` changes the goal's grants (src/vocab/grants.ts). Every word is
 * a grant word; there is none for an outward effect, so `may: { push: true }` is refused as an unknown key.
 */
export const MAY = z.strictObject({
  write: z.enum(["none", "subject", "worktree"]).optional(),
  repo: z.enum(["base", "head"]).optional(),
  subject: z.boolean().optional(),
  exec: z.enum(["inspect", "checks", "any"]).optional(),
  config: z.enum(["isolated", "repo"]).optional(),
  credentials: z.boolean().optional(),
  paths: z.array(z.string().regex(/^[^/][^\0]*$/, "a glob relative to the run's folder")).min(1).optional(),
});

/** `with: { skills: [<name>…], do: "<text>", may: {…} }` plus a capability's own params; strict, so an unknown key is refused. */
export function capabilityParams(extra: z.ZodRawShape = {}) {
  return z.strictObject({
    skills: z.array(Name).min(1).refine(unique("skill"), "a skill is named twice").optional(),
    do: z.string().min(1).optional(),
    may: MAY.optional(),
    ...extra,
  });
}

export const CAPABILITY_PARAMS = capabilityParams();

/** A file in the subject folder: a plain name, no folder. */
const FileName = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, "a file name in the subject folder");

/** The writer's text product (experiment): the files hashed together, and the end check `end ok` must pass. */
export const WRITER_PARAMS = capabilityParams({
  files: z.array(FileName).min(1).refine(unique("file"), "a file is named twice").optional(),
  check: Name.optional(),
});

/** The decider's decision (experiment): the values `flaiwheel outcome` takes. */
export const DECIDER_PARAMS = capabilityParams({
  of: z.array(Name).min(1).refine(unique("value"), "a value is named twice").optional(),
});

/** Today's triage outcomes: the decider's values when a goal names none. */
export const DEFAULT_CHOICES = ["accept", "needs-info", "duplicate", "wont-fix"] as const;

/** The skills flaiwheel ships, one folder each in src/skills (SPEC §10.6). */
export const BUILTIN_SKILLS = ["flaiwheel-build", "flaiwheel-decide", "flaiwheel-review", "flaiwheel-slice", "flaiwheel-spec", "review-security"] as const;

/** Each capability's default skill; its module declares it as `defaultSkill`. */
export const DEFAULT_SKILLS = { writer: "flaiwheel-spec", builder: "flaiwheel-build", judge: "flaiwheel-review", decider: "flaiwheel-decide" } as const;

