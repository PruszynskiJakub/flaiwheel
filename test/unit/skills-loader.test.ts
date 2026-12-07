/**
 * Skills named by a goal (SPEC §4.1 `with`, §4.2, §5, §10.6; NOTES, Rulings 2026-12-05, D2): the capability module's
 * `with:` schema and default skill, the default written in before overlays, an overlay's skills and `do:` merged, and
 * the load refusal (an unknown skill; no size refusal since D8: nothing inlines a skill), each built-in under 3 KB.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readSkillInfos } from "../../src/config/read.ts";
import { explainPolicy, loadPolicies } from "../../src/loader/index.ts";
import { BUILTIN_SKILLS, CAPABILITY_MODULES, defaultSkillOf } from "../../src/vocab/index.ts";
import { codes, graphOf, load } from "../helpers/load.ts";

const SKILLS_DIR = join(import.meta.dir, "..", "..", "src", "skills");

describe("capability modules declare their with: schema and default skill (SPEC §5)", () => {
  test("defaults: writer flaiwheel-spec, builder flaiwheel-build, judge flaiwheel-review, decider flaiwheel-decide; judge/<area> review-<area>", () => {
    expect(CAPABILITY_MODULES.writer.defaultSkill).toBe("flaiwheel-spec");
    expect(CAPABILITY_MODULES.builder.defaultSkill).toBe("flaiwheel-build");
    expect(CAPABILITY_MODULES.judge.defaultSkill).toBe("flaiwheel-review");
    expect(CAPABILITY_MODULES.decider.defaultSkill).toBe("flaiwheel-decide");
    expect(defaultSkillOf("judge/security")).toBe("review-security");
    expect(defaultSkillOf("builder")).toBe("flaiwheel-build");
  });
  test("the schema takes skills and do, nothing else", () => {
    const p = CAPABILITY_MODULES.builder.params;
    expect(p.safeParse({ skills: ["flaiwheel-build"], do: "Keep the CLI flags." }).success).toBe(true);
    expect(p.safeParse({}).success).toBe(true);
    expect(p.safeParse({ fast: true }).success).toBe(false);
    expect(p.safeParse({ skills: [] }).success).toBe(false);
    expect(p.safeParse({ skills: ["Not Kebab"] }).success).toBe(false);
    expect(p.safeParse({ do: 3 }).success).toBe(false);
  });
  test("every built-in is a folder in src/skills with a SKILL.md, and nothing else is there", () => {
    expect(readdirSync(SKILLS_DIR).sort()).toEqual([...BUILTIN_SKILLS].sort());
    for (const s of BUILTIN_SKILLS) expect(existsSync(join(SKILLS_DIR, s, "SKILL.md"))).toBe(true);
  });
});

describe("the loader writes the default skill into every by: goal (SPEC §4.2)", () => {
  test("story pins each run's skills", () => {
    const g = graphOf(load(), "story");
    const w = (n: string) => g.goals.find((x) => x.name === n)!.with;
    expect(w("spec")).toEqual({ skills: ["flaiwheel-spec"] });
    expect(w("code")).toEqual({ skills: ["flaiwheel-build"] });
    expect(w("review")).toEqual({ skills: ["flaiwheel-review"] });
    expect(w("tests")).toBeUndefined(); // a check takes no with:
    expect(graphOf(load(), "triage").goals.find((x) => x.name === "outcome")!.with).toEqual({ skills: ["flaiwheel-decide"] });
  });
  test("a written list replaces the default; judge/security gets review-security", () => {
    const r = load({
      policies: {
        "s.yaml": "policy: s\nextends: pr-delivery\nstarts: { issue: { labels: [flaiwheel, s, x] } }\ngoals:\n  review: { by: judge, on: code, needs: [tests], rework: builder, with: { skills: [review-security] } }\n  sec: { by: judge/security, on: code, needs: [tests] }\n  pr: { door: open-pr, on: description, needs: [review, sec], rework: builder }\n",
      },
    });
    expect(codes(r)).toEqual([]);
    const g = graphOf(r, "s");
    expect(g.goals.find((x) => x.name === "review")!.with).toEqual({ skills: ["review-security"] });
    expect(g.goals.find((x) => x.name === "sec")!.with).toEqual({ skills: ["review-security"] });
  });
  test("an overlay's skills add to the default; its do: is appended as its own paragraph", () => {
    const team = `overlays:
  - goals:
      review: { with: { skills: [review-security], do: "Look at the auth module." } }
  - goals:
      review: { with: { do: "Mind the migrations." } }
`;
    const story = graphOf(load({ team }), "story");
    expect(story.goals.find((x) => x.name === "review")!.with).toEqual({
      skills: ["flaiwheel-review", "review-security"],
      do: "Look at the auth module.\n\nMind the migrations.",
    });
  });
  test("a goal an overlay adds gets its default too", () => {
    const team = "overlays:\n  - goals:\n      second-review: { by: judge, on: code, needs: [tests], rework: builder }\n      pr: { needs: [second-review] }\n";
    expect(graphOf(load({ team }), "story").goals.find((x) => x.name === "second-review")!.with).toEqual({ skills: ["flaiwheel-review"] });
  });
});

describe("skill refusals (SPEC §4.2 step 3)", () => {
  const withSkills = (list: string) =>
    `policy: s\nextends: pr-delivery\nstarts: { issue: { labels: [flaiwheel, s, x] } }\ngoals:\n  code: { by: builder, with: { skills: [${list}] } }\n`;
  test("a skill neither built-in nor in .flaiwheel/skills is refused", () => {
    const r = load({ policies: { "s.yaml": withSkills("flaiwheel-build, our-style") } });
    expect(codes(r)).toEqual(["unknown-skill"]);
    expect(r.refusals[0]!.message).toBe("s: goal code: unknown skill our-style (built-in: flaiwheel-build, flaiwheel-decide, flaiwheel-pr, flaiwheel-review, flaiwheel-slice, flaiwheel-spec, review-security; .flaiwheel/skills: none)");
  });
  test("a repo skill in .flaiwheel/skills is known", () => {
    const r = loadPolicies({ ...input(withSkills("flaiwheel-build, our-style")), skills: [...builtinInfos(), { name: "our-style", from: "repo", bytes: 300 }] });
    expect(codes(r)).toEqual([]);
  });
  test("judge/<area> without a review-<area> skill is refused", () => {
    const r = load({ policies: { "s.yaml": "policy: s\nextends: pr-delivery\nstarts: { issue: { labels: [flaiwheel, s, x] } }\ngoals:\n  review: { by: judge/perf, on: code, needs: [tests], rework: builder }\n" } });
    expect(codes(r)).toContain("unknown-skill");
  });
  test("a goal's skills are not refused for their size (D8: a brief names a skill by path, never inlines it)", () => {
    const r = loadPolicies({ ...input(withSkills("flaiwheel-build, big")), skills: [...builtinInfos(), { name: "big", from: "repo", bytes: 30_000 }] });
    expect(codes(r)).toEqual([]);
  });
  test("each built-in SKILL.md stays under 3 KB (SPEC §10.6: short, pointing to sibling files for detail)", () => {
    for (const name of BUILTIN_SKILLS) expect(Buffer.byteLength(readFileSync(join(SKILLS_DIR, name, "SKILL.md")))).toBeLessThan(3 * 1024);
  });
  test("each built-in reads whole when loaded by name (D10): its name, one Done when line, how to end; nothing that assumes Bash runs flaiwheel only", () => {
    for (const name of BUILTIN_SKILLS) {
      const text = readFileSync(join(SKILLS_DIR, name, "SKILL.md"), "utf8");
      expect([name, /^---\nname: ([a-z-]+)\n/.exec(text)?.[1]]).toEqual([name, name]);
      expect([name, text.split("\n").filter((l) => l.startsWith("Done when: ")).length]).toEqual([name, 1]);
      expect([name, text.includes("end as your brief's How to end says")]).toEqual([name, true]);
      for (const t of ["commands only", "Read, Glob and Grep", "before anything else", "SKILL.md"]) expect([name, text.includes(t)]).toEqual([name, false]);
    }
  });
  test("the built-in review and review-security load together", () => {
    const team = "overlays:\n  - goals:\n      review: { with: { skills: [review-security] } }\n";
    const r = loadPolicies({ ...input(), team: { label: ".flaiwheel/team.yaml", text: team }, skills: builtinInfos() });
    expect(codes(r)).toEqual([]);
  });
  test("a skill named twice is unknown-with", () => {
    const r = load({ policies: { "s.yaml": withSkills("flaiwheel-build, flaiwheel-build") } });
    expect(codes(r)).toEqual(["unknown-with"]);
    expect(r.refusals[0]!.message).toContain("a skill is named twice");
  });
  test("a key the schema doesn't know is unknown-with", () => {
    expect(codes(load({ policies: { "s.yaml": "policy: s\nextends: pr-delivery\nstarts: { issue: { labels: [flaiwheel, s, x] } }\ngoals:\n  code: { by: builder, with: { fast: true } }\n" } }))).toEqual(["unknown-with"]);
  });
});

describe("explain names a goal's skills only where they differ from the default (SPEC §11)", () => {
  test("defaults are not shown; an added skill is", () => {
    expect(explainPolicy(load(), "story").ok && (explainPolicy(load(), "story") as { text: string }).text).not.toContain("skills");
    const team = "overlays:\n  - goals:\n      review: { with: { skills: [review-security] } }\n";
    const r = explainPolicy(load({ team }), "story");
    expect(r.ok).toBe(true);
    const line = (r as { text: string }).text.split("\n").find((l) => /^\s*\d+\s+review\s/.test(l))!;
    expect(line).toContain("skills: flaiwheel-review, review-security");
  });
});

function builtinInfos() {
  return readSkillInfos(join(import.meta.dir, "no-such-repo")).filter((s) => s.from === "built-in");
}

function input(policy?: string) {
  const { readBuiltins } = require("../../src/config/read.ts");
  return {
    builtins: readBuiltins(),
    policies: policy ? [{ label: ".flaiwheel/policies/s.yaml", text: policy }] : [],
    repo: { label: ".flaiwheel/repo.yaml", text: "owner: you\nchecks: { tests: sh test.sh }\n" },
    crew: { label: ".flaiwheel/crew.yaml", text: "staff:\n  writer: { harness: scripted }\n  builder: { harness: scripted }\n  judge: { harness: scripted }\n  decider: { harness: scripted }\n" },
  };
}
