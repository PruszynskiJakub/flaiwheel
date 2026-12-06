/** Skills in the goal graph (SPEC §4.2, §10.6): the default written in, and the refusals. Pure. */
import { BUILTIN_SKILLS } from "../vocab/capabilities/params.ts";
import { defaultSkillOf } from "../vocab/capabilities/index.ts";
import type { Refusal, SkillInfo } from "./types.ts";
import type { Work } from "./work.ts";

/** A `by:` goal without `skills` gets its capability's default, so the pinned graph names every run's skills. */
export function writeDefaultSkills(work: Work): void {
  for (const g of work.goals.values()) {
    if (g.producer.kind !== "by") continue;
    if (g.with !== undefined && g.with.skills !== undefined) continue;
    g.with = { skills: [defaultSkillOf(g.producer.name)], ...(g.with ?? {}) };
  }
}

/** The skills of a by: goal as the graph names them (its default when the graph predates skills). */
export function skillsOf(goal: { producer: { kind: string; name: string }; with?: Record<string, unknown> }): string[] {
  const s = goal.with?.skills;
  if (Array.isArray(s) && s.every((x) => typeof x === "string")) return s as string[];
  return goal.producer.kind === "by" ? [defaultSkillOf(goal.producer.name)] : [];
}

/** The skills a load knows: as given, else the built-ins with unknown sizes. */
export function knownSkills(given: SkillInfo[] | undefined): SkillInfo[] {
  return given ?? BUILTIN_SKILLS.map((name) => ({ name, from: "built-in" as const, bytes: 0 }));
}

/** Refuse a skill nobody has. A skill's size is not refused (D8): a brief names it by path and never inlines it. */
export function skillRefusals(work: Work, skills: readonly SkillInfo[]): Refusal[] {
  const out: Refusal[] = [];
  const byName = new Map(skills.map((s) => [s.name, s]));
  const list = (from: SkillInfo["from"]) => skills.filter((s) => s.from === from).map((s) => s.name).sort().join(", ") || "none";
  for (const g of work.goals.values()) {
    if (g.producer.kind !== "by") continue;
    const names = g.with?.skills;
    if (!Array.isArray(names) || !names.every((n) => typeof n === "string")) continue; // the schema refuses it
    const where = { policy: work.name, goal: g.name };
    for (const n of names as string[]) {
      if (byName.has(n)) continue;
      out.push({ code: "unknown-skill", ...where, message: `${work.name}: goal ${g.name}: unknown skill ${n} (built-in: ${list("built-in")}; .flaiwheel/skills: ${list("repo")})` });
    }
  }
  return out;
}
