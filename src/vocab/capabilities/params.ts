/**
 * What every capability takes in `with:` (SPEC §4.1, §5, §10.6): the skills its run follows and orientation text for
 * the goal. Pure. The method itself is in the skills (src/skills), not here.
 */
import { z } from "zod";
import { capabilityOf, Name } from "../../schema/common.ts";

/** `with: { skills: [<name>…], do: "<text>" }` on a `by:` goal, both optional; strict, so an unknown key is refused. */
export const CAPABILITY_PARAMS = z.strictObject({
  skills: z
    .array(Name)
    .min(1)
    .refine((xs) => new Set(xs).size === xs.length, "a skill is named twice")
    .optional(),
  do: z.string().min(1).optional(),
});

/** The skills flaiwheel ships, one folder each in src/skills (SPEC §10.6). */
export const BUILTIN_SKILLS = ["flaiwheel-build", "flaiwheel-decide", "flaiwheel-review", "flaiwheel-slice", "flaiwheel-spec", "review-security"] as const;

/** Each capability's default skill; its module declares it as `defaultSkill`. */
export const DEFAULT_SKILLS = { writer: "flaiwheel-spec", builder: "flaiwheel-build", judge: "flaiwheel-review", decider: "flaiwheel-decide" } as const;

/**
 * The default skill of a capability ref: its capability's for a bare ref, `review-<area>` for `judge/<area>` (SPEC §3),
 * and `flaiwheel-<skill>` for any other `<capability>/<skill>` (`writer/slice` → `flaiwheel-slice`; fan-out experiment).
 */
export function defaultSkillOf(ref: string): string {
  const slash = ref.indexOf("/");
  if (slash < 0) return DEFAULT_SKILLS[capabilityOf(ref)];
  const part = ref.slice(slash + 1);
  return capabilityOf(ref) === "judge" ? `review-${part}` : `flaiwheel-${part}`;
}

