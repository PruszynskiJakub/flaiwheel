import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { explainPolicy, matchPolicy, renderCheck, renderMatch } from "../../src/loader/index.ts";
import { FlatGraph, validateEntry } from "../../src/schema/index.ts";
import { defaultSkillOf } from "../../src/vocab/index.ts";
import { codes, CREW, goalNames, graphOf, load, MIGRATIONS } from "../helpers/load.ts";

const STORY_ORDER = ["spec", "spec-approved", "code", "tests", "review", "description", "pr", "up-to-date", "comments", "ready-approved", "ready", "merged"];

/** A minimal base used by refusal tests: one agent goal reaching done. */
const base = (goals: string, extra = "") => `policy: p\ngoals:\n${goals}\ndone: [last]\n${extra}`;

function refusalsFor(policies: Record<string, string>, team?: string) {
  const r = load({ builtins: false, policies, ...(team !== undefined ? { team } : {}) });
  return r;
}

describe("built-ins", () => {
  test("load without refusals or warnings", () => {
    const r = load();
    expect(r.refusals).toEqual([]);
    expect(r.warnings).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.policies.map((p) => [p.name, p.base])).toEqual([
      ["pr-delivery", true],
      ["story", false],
      ["hotfix", false],
      ["triage", false],
      ["epic", false],
      ["slice", false],
    ]);
  });

  test("graph order for story is the spec's", () => {
    expect(goalNames(load(), "story")).toEqual(STORY_ORDER);
  });

  test("triage and pr-delivery order", () => {
    const r = load();
    expect(goalNames(r, "triage")).toEqual(["outcome", "labelled"]);
    expect(goalNames(r, "pr-delivery")).toEqual(STORY_ORDER.slice(2));
  });

  test("the flat graph validates and pins in subject.started", () => {
    const g = graphOf(load({ team: MIGRATIONS }), "story");
    expect(FlatGraph.parse(g)).toEqual(g);
    const entry = {
      v: 1, seq: 2, id: "issue-1:2", at: "2026-12-04T00:00:00.000Z", subject: "issue-1", author: "runtime",
      kind: "subject.started", data: { policy: "story", graph: JSON.parse(JSON.stringify(g)), issue: 1, title: "Add ok file", owner: "you" },
    };
    expect(validateEntry(entry).ok).toBe(true);
    expect(g.limits).toEqual({ rework: 2, time: 3_600_000, wait: 259_200_000 });
    expect(g.extends).toEqual(["pr-delivery"]);
    expect(g.starts).toEqual({ issue: { labels: ["flaiwheel"], assignee: "owner" } });
    expect(g.sources).toEqual(["built-in pr-delivery", "built-in story"]);
    expect(g.overlays).toEqual(["team.yaml#1"]);
  });

  test("people last: approvals on code wait for the checks and agents on code", () => {
    const g = graphOf(load({ team: MIGRATIONS }), "story");
    const by = (n: string) => g.goals.find((x) => x.name === n)!;
    expect(by("ready-approved").peopleLast).toEqual(["tests", "review", "description"]);
    expect(by("migration-approved").peopleLast).toEqual(["tests", "review", "description"]);
    expect(by("spec-approved").peopleLast).toBeUndefined();
    expect(by("code").peopleLast).toBeUndefined();
  });
});

describe("extends and without", () => {
  test("a child's goal replaces the parent's whole, in the parent's position", () => {
    const r = load();
    const story = graphOf(r, "story");
    const code = story.goals.find((g) => g.name === "code")!;
    expect(code).toMatchObject({ on: ["spec-approved"], needs: [], source: ["story"] });
    // declaration order puts code first (the parent's position): pr-delivery alone starts with it
    expect(goalNames(r, "pr-delivery")[0]).toBe("code");
  });

  test("child limit keys replace the parent's; done is inherited; starts is not", () => {
    const r = load({ policies: { "base2.yaml": "policy: base2\nextends: story\nlimits: { wait: 1d }\n" } });
    const hotfix = r.policies.find((p) => p.name === "hotfix")!;
    expect(hotfix.limitsText).toEqual({ rework: 1, time: "30m", wait: "3d" });
    expect(hotfix.graph!.done).toEqual(["merged"]);
    const b2 = r.policies.find((p) => p.name === "base2")!;
    expect(b2.base).toBe(true);
    expect(b2.graph!.starts).toBeUndefined();
    expect(b2.graph!.extends).toEqual(["story", "pr-delivery"]);
    expect(b2.limitsText).toEqual({ rework: 2, time: "60m", wait: "1d" });
  });

  test("without removes goals and the references to them", () => {
    const r = load({
      policies: { "quick.yaml": "policy: quick\nextends: pr-delivery\nwithout: [comments]\nstarts: { issue: { labels: [flaiwheel, quick, fast] } }\n" },
    });
    expect(r.refusals).toEqual([]);
    const g = graphOf(r, "quick");
    expect(g.goals.map((x) => x.name)).not.toContain("comments");
    expect(g.goals.find((x) => x.name === "ready")!.needs).toEqual(["ready-approved", "up-to-date"]);
    expect(r.warnings).toEqual([]);
  });

  test("warning: without removes more than a third of the parent", () => {
    const r = load({
      policies: {
        "thin.yaml":
          "policy: thin\nextends: pr-delivery\nwithout: [comments, up-to-date, ready-approved, tests]\nstarts: { issue: { labels: [flaiwheel, thin, fast] } }\n",
      },
    });
    expect(r.warnings.map((w) => w.code)).toEqual(["without-third"]);
    expect(r.warnings[0]!.message).toBe("thin: without removes 4 of pr-delivery's 10 goals (more than a third)");
  });

  test("refusals: unknown parent, extends cycle, without of an unknown goal, without without extends", () => {
    expect(codes(load({ policies: { "a.yaml": "policy: a\nextends: nope\n" } }))).toEqual(["extends"]);
    const cyc = load({ builtins: false, policies: { "a.yaml": "policy: a\nextends: b\n", "b.yaml": "policy: b\nextends: a\n" } });
    expect(codes(cyc)).toEqual(["extends", "extends"]);
    expect(cyc.refusals[0]!.message).toBe("a: extends cycle: a -> b -> a");
    expect(codes(load({ policies: { "a.yaml": "policy: a\nextends: pr-delivery\nwithout: [nope]\n" } }))).toEqual(["without"]);
    expect(codes(refusalsFor({ "a.yaml": base("  last: { by: builder }", "without: [last]") }))).toContain("without");
  });

  test("a child of a refused policy is refused", () => {
    // the child replaces the parent's bad goal, so it inherits nothing wrong: only the cascade refuses it
    const child = "policy: b\nextends: p\ngoals:\n  last: { by: builder }\n";
    const r = load({ builtins: false, policies: { "a.yaml": base("  last: { door: fly }"), "b.yaml": child } });
    expect(r.policies.find((p) => p.name === "b")!.refused).toBe(true);
    expect(r.refusals.filter((x) => x.policy === "b").map((x) => x.message)).toEqual(["b: its parent p is refused"]);
    // with a sound parent the same child loads
    const ok = load({ builtins: false, policies: { "a.yaml": base("  last: { by: writer }"), "b.yaml": child } });
    expect(ok.policies.find((p) => p.name === "b")!.refused).toBe(false);
  });
});

describe("refusals (SPEC §4.2 step 3)", () => {
  test("a goal with zero or two producers", () => {
    const zero = refusalsFor({ "a.yaml": base("  last: { needs: [] }") });
    expect(codes(zero)).toEqual(["producers"]);
    expect(zero.refusals[0]!.message).toBe(".flaiwheel/policies/a.yaml: goal last has no producer; a goal has exactly one");
    const two = refusalsFor({ "a.yaml": base("  last: { by: builder, run: tests }") });
    expect(two.refusals[0]!.message).toContain("goal last has 2 producers (by, run)");
    const ov = refusalsFor({ "a.yaml": base("  last: { by: builder }") }, "overlays:\n  - goals:\n      last: { by: builder, door: open-pr }\n");
    expect(codes(ov)).toEqual(["producers"]);
  });

  test("a cycle", () => {
    const r = refusalsFor({ "a.yaml": base("  a: { by: builder, needs: [last] }\n  last: { by: writer, needs: [a] }") });
    expect(codes(r)).toEqual(["cycle"]);
    expect(r.refusals[0]!.message).toBe("p: cycle: a -> last -> a");
  });

  test("a dangling goal", () => {
    const r = refusalsFor({ "a.yaml": base("  extra: { by: writer }\n  last: { by: builder }") });
    expect(codes(r)).toEqual(["dangling"]);
    expect(r.refusals[0]!.goal).toBe("extra");
  });

  test("a rework capability that can't produce what it reacts to", () => {
    const r = refusalsFor({ "a.yaml": base("  code: { by: builder }\n  last: { run: tests, on: code, rework: writer }") });
    expect(codes(r)).toEqual(["rework"]);
    expect(r.refusals[0]!.message).toBe("p: goal last: rework writer: nothing last stands on makes text");
    // reworking the writer is fine when the goal stands on its text
    const ok = refusalsFor({ "a.yaml": base("  spec: { by: writer }\n  last: { approve: owner, on: spec, rework: writer }") });
    expect(codes(ok)).toEqual([]);
  });

  // fanout-goals §4.3: the rework capability must make the product kind of something upstream
  test("rework builder accepted when an upstream goal produces code via by: builder/x", () => {
    const r = refusalsFor({ "a.yaml": base("  code: { by: builder/x, with: { skills: [flaiwheel-build] } }\n  last: { run: tests, on: code, rework: builder }") });
    expect(codes(r)).toEqual([]);
  });

  test("rework builder refused when nothing upstream makes code", () => {
    const r = refusalsFor({ "a.yaml": base("  spec: { by: writer }\n  last: { approve: owner, on: spec, rework: builder }") });
    expect(codes(r)).toEqual(["rework"]);
    expect(r.refusals[0]!.message).toBe("p: goal last: rework builder: nothing last stands on makes code");
  });

  test("rework writer/slice refused unless a goal is by: writer/slice exactly", () => {
    const plain = refusalsFor({ "a.yaml": base("  spec: { by: writer }\n  last: { approve: owner, on: spec, rework: writer/slice }") });
    expect(codes(plain)).toEqual(["rework"]);
    expect(plain.refusals[0]!.message).toBe("p: goal last: rework writer/slice: no goal last stands on is by: writer/slice");
    const other = refusalsFor({ "a.yaml": base("  spec: { by: writer/other, with: { skills: [flaiwheel-spec] } }\n  last: { approve: owner, on: spec, rework: writer/slice }") });
    expect(codes(other)).toEqual(["rework"]);
    const ok = refusalsFor({ "a.yaml": base("  spec: { by: writer/slice, with: { skills: [flaiwheel-spec] } }\n  last: { approve: owner, on: spec, rework: writer/slice }") });
    expect(codes(ok)).toEqual([]);
  });

  test("existing story/pr-delivery/hotfix/triage still load", () => {
    const r = load();
    expect(r.refusals).toEqual([]);
    expect(r.policies.map((p) => p.name)).toEqual(["pr-delivery", "story", "hotfix", "triage", "epic", "slice"]);
  });

  test("an on: at a kind the producer can't consume", () => {
    const r = refusalsFor({ "a.yaml": base("  spec: { by: writer }\n  last: { by: judge, on: spec }") });
    expect(codes(r)).toEqual(["on-kind"]);
    expect(r.refusals[0]!.message).toBe("p: goal last: by judge can't read spec's product (text)");
    const b = refusalsFor({ "a.yaml": base("  last: { door: open-pr, on: base }") });
    expect(b.refusals.map((x) => x.message)).toEqual(["p: goal last: door open-pr can't be on base"]);
  });

  test("an overlay that loosens", () => {
    const team = (goal: string) => `overlays:\n  - goals:\n      ${goal}\n`;
    const r1 = load({ team: team("tests: { rework: writer }") });
    expect(new Set(codes(r1))).toEqual(new Set(["loosens"]));
    expect(r1.refusals[0]!.message).toBe("pr-delivery: team.yaml#1 loosens tests: changes rework builder to writer");
    // slice has no ready (the overlay is skipped there), so it is refused only through its refused parent
    expect(new Set(codes(load({ team: team("ready: { rework: builder }") })))).toEqual(new Set(["loosens", "extends"]));
    expect(new Set(codes(load({ team: team("review: { if: paths(src/**) }") })))).toEqual(new Set(["loosens"]));
    const wall = "overlays:\n  - goals: { pr: { with: { wall: [A] } } }\n";
    const flat = load({ policies: { "w.yaml": "policy: w\nextends: pr-delivery\nstarts: { issue: { labels: [w] } }\ngoals:\n  pr: { door: open-pr, needs: [review], rework: builder, with: { wall: x } }\n" }, team: wall });
    expect(flat.refusals.filter((x) => x.policy === "w").map((x) => x.code)).toContain("loosens");
  });

  test("an overlay must keep a goal's producer", () => {
    const r = load({ team: "overlays:\n  - goals:\n      review: { run: tests }\n      pr: { needs: [review] }\n" });
    expect(new Set(codes(r))).toEqual(new Set(["producer-mismatch"]));
    expect(r.refusals[0]!.message).toBe("pr-delivery: team.yaml#1 gives review the producer run tests, but it is by judge");
  });

  test("an unknown module, check or with: key", () => {
    expect(codes(refusalsFor({ "a.yaml": base("  last: { door: fly }") }))).toEqual(["unknown-module"]);
    expect(codes(refusalsFor({ "a.yaml": base("  last: { observe: weather }") }))).toEqual(["unknown-module"]);
    expect(codes(refusalsFor({ "a.yaml": "policy: p\nstarts: { webhook: {} }\ngoals: { last: { by: builder } }\ndone: [last]\n" }))).toEqual([
      "unknown-module",
    ]);
    const chk = refusalsFor({ "a.yaml": base("  code: { by: builder }\n  last: { run: lint, on: code }") });
    expect(chk.refusals.map((x) => x.message)).toEqual(["p: goal last: unknown check lint (repo.yaml checks: tests)"]);
    const w = refusalsFor({ "a.yaml": base("  last: { door: open-pr, with: { walls: [x] } }") });
    expect(codes(w)).toEqual(["unknown-with"]);
    expect(codes(refusalsFor({ "a.yaml": base("  last: { by: builder, with: { fast: true } }") }))).toEqual(["unknown-with"]);
  });

  test("names that point nowhere: on, needs, done", () => {
    expect(codes(refusalsFor({ "a.yaml": base("  last: { by: builder, needs: [ghost] }") }))).toEqual(["unknown-goal"]);
    expect(codes(refusalsFor({ "a.yaml": "policy: p\ngoals: { a: { by: builder } }\ndone: [ghost]\n" }))).toEqual(["unknown-goal", "dangling"]);
  });

  test("bad starts params and bad if: expressions", () => {
    expect(codes(refusalsFor({ "a.yaml": "policy: p\nstarts: { issue: { label: [x] } }\ngoals: { last: { by: builder } }\ndone: [last]\n" }))).toEqual([
      "starts",
    ]);
    expect(codes(refusalsFor({ "a.yaml": base("  last: { by: builder, if: colour(red) }") }))).toEqual(["if"]);
    expect(codes(refusalsFor({ "a.yaml": base("  last: { by: builder }") }, "overlays:\n  - if: paths(a) or paths(b)\n"))).toEqual(["if"]);
  });

  test("the crew can't staff a capability", () => {
    const r = load({ crew: "staff:\n  writer: { harness: scripted }\n  builder: { harness: scripted }\n  decider: { harness: scripted }\n" });
    expect(codes(r)).toEqual(["crew-staff"]);
    expect(r.refusals[0]!.message).toBe("crew.yaml staffs no judge (needed by pr-delivery.review, story.review, hotfix.review, epic.review, slice.review)");
    // a skill is staffed by its capability's line
    const skill = load({ team: "overlays:\n  - goals:\n      sec: { by: judge/security, on: code }\n      pr: { needs: [sec] }\n" });
    expect(skill.refusals).toEqual([]);
  });

  test("the crew breaks apart", () => {
    const crew = `${CREW.replace("builder: { harness: scripted }", "builder: { harness: claude, model: opus }").replace("judge:   { harness: scripted }", "judge: { harness: claude, model: claude-opus-4-1 }")}apart:\n  - [builder, judge]\n`;
    const r = load({ crew });
    expect(codes(r)).toEqual(["crew-apart"]);
    expect(r.refusals[0]!.message).toContain("both are staffed by the opus family");
    const ok = load({ crew: crew.replace("claude-opus-4-1", "sonnet") });
    expect(ok.refusals).toEqual([]);
    // the per-machine override counts
    const over = load({ crew: crew.replace("claude-opus-4-1", "sonnet"), crewOverride: "staff:\n  judge: { model: opus }\n" });
    expect(codes(over)).toEqual(["crew-apart"]);
  });

  test("an override for a ref without its own line goes on top of the capability's line", () => {
    const crew = `${CREW.replace("builder: { harness: scripted }", "builder: { harness: claude, model: opus }").replace("judge:   { harness: scripted }", "judge: { harness: claude, model: sonnet }")}apart:\n  - [builder, judge/security]\n`;
    const team = "overlays:\n  - goals:\n      sec: { by: judge/security, on: code }\n      pr: { needs: [sec] }\n";
    expect(load({ crew, team }).refusals).toEqual([]);
    // judge/security has no line in crew.yaml: the override is applied, not dropped, so apart breaks
    const over = load({ crew, team, crewOverride: "staff:\n  judge/security: { model: opus }\n" });
    expect(codes(over)).toEqual(["crew-apart"]);
    expect(over.crew!.staff["judge/security"]).toEqual({ harness: "claude", model: "opus" });
    expect(over.crew!.staff.judge).toEqual({ harness: "claude", model: "sonnet" });
    // a ref crew.yaml doesn't staff at all can't be staffed by the override
    const none = load({ crew: CREW.replace("  decider: { harness: scripted }\n", ""), builtins: false, policies: { "a.yaml": "policy: p\ngoals:\n  last: { by: builder }\ndone: [last]\n" }, crewOverride: "staff:\n  decider: { harness: claude }\n" });
    expect(codes(none)).toEqual(["crew-override"]);
    expect(none.refusals[0]!.message).toBe("~/.config/flaiwheel/crew.yaml overrides decider, which crew.yaml doesn't staff");
  });

  test("a policy defined twice; a file that doesn't parse", () => {
    expect(codes(load({ policies: { "s.yaml": "policy: story\ngoals: { a: { by: builder } }\ndone: [a]\n" } }))).toEqual(["duplicate"]);
    expect(codes(load({ policies: { "s.yaml": "policy: [" } }))).toEqual(["parse"]);
    expect(codes(load({ repo: "checks: {}\n" }))[0]).toBe("parse");
  });
});

describe("warnings (SPEC §4.2 step 4)", () => {
  test("on: x and needs: [x] both written", () => {
    const r = refusalsFor({ "a.yaml": base("  code: { by: builder }\n  last: { run: tests, on: code, needs: [code] }") });
    expect(r.refusals).toEqual([]);
    expect(r.warnings.map((w) => w.message)).toEqual(["p: goal last writes both on: code and needs: [code]"]);
  });

  test("on: a goal with an if: the consumer doesn't share (it would stay blocked when the target is off)", () => {
    const r = refusalsFor({
      "a.yaml": base("  code: { by: builder }\n  review: { by: judge, on: code, if: labels(risky) }\n  last: { by: builder, on: review }"),
    });
    expect(r.refusals).toEqual([]);
    expect(r.warnings.map((w) => w.code)).toEqual(["on-conditional"]);
    expect(r.warnings[0]!.message).toBe("p: goal last is on: review, which has if: labels(risky); when review is off, last stays blocked");
    const same = refusalsFor({
      "a.yaml": base("  code: { by: builder }\n  review: { by: judge, on: code, if: labels(risky) }\n  last: { by: builder, on: review, if: labels(risky) }"),
    });
    expect(same.warnings).toEqual([]);
  });

  test("an overlay's added goals share its if:, so one on: another is no warning", () => {
    const r = load({ team: "overlays:\n  - if: paths(auth/**)\n    goals:\n      sec-review: { by: judge, on: code, rework: builder }\n      sec-fix: { by: builder, on: sec-review }\n      ready: { needs: [sec-fix] }\n" });
    expect(r.refusals).toEqual([]);
    expect(r.warnings).toEqual([]);
  });

  test("an overlay that applies to no policy", () => {
    const r = load({ team: "overlays:\n  - goals:\n      ready: { needs: [nothing-here] }\n" });
    expect(r.warnings.map((w) => w.code)).toEqual(["overlay-unused"]);
    expect(r.warnings[0]!.message).toBe(
      "team.yaml#1 applies to no policy (story: missing hook nothing-here; hotfix: missing hook nothing-here; triage: missing hook ready, nothing-here; epic: missing hook nothing-here; slice: missing hook ready, nothing-here)",
    );
  });
});

describe("overlays", () => {
  test("skipped whole for a policy when a hook is missing", () => {
    const r = load({ team: MIGRATIONS });
    const triage = r.policies.find((p) => p.name === "triage")!;
    expect(triage.overlays[0]).toMatchObject({ state: "skipped", missing: ["code", "ready"] });
    expect(goalNames(r, "triage")).toEqual(["outcome", "labelled"]);
    const story = r.policies.find((p) => p.name === "story")!;
    expect(story.overlays[0]).toMatchObject({ state: "applied", dynamicIf: ["paths(migrations/**)"] });
  });

  test("an added goal carries the overlay's if; merges take the union of needs", () => {
    const g = graphOf(load({ team: MIGRATIONS }), "story");
    const ma = g.goals.find((x) => x.name === "migration-approved")!;
    expect(ma).toMatchObject({ producer: { kind: "approve", name: "owner" }, on: ["code"], if: ["paths(migrations/**)"], source: ["team.yaml#1"] });
    const ready = g.goals.find((x) => x.name === "ready")!;
    expect(ready.needs).toEqual(["ready-approved", "up-to-date", "comments", "migration-approved"]);
    expect(ready.source).toEqual(["pr-delivery", "team.yaml#1"]);
    expect(ready.if).toBeUndefined();
    expect(g.goals.map((x) => x.name)).toEqual([...STORY_ORDER.slice(0, 10), "migration-approved", "ready", "merged"]);
  });

  test("list params take the union; limits take the minimum", () => {
    const team = `overlays:
  - goals: { pr: { with: { wall: [INTERNAL-ONLY] } } }
    limits: { rework: 5, time: 10m }
  - goals: { pr: { with: { wall: [SECRET, INTERNAL-ONLY] } } }
    limits: { rework: 1, wait: 1h }
`;
    const r = load({ team });
    expect(r.refusals).toEqual([]);
    const story = r.policies.find((p) => p.name === "story")!;
    expect(story.graph!.goals.find((x) => x.name === "pr")!.with).toEqual({ wall: ["INTERNAL-ONLY", "SECRET"] });
    expect(story.limitsText).toEqual({ rework: 1, time: "10m", wait: "1h" });
    expect(r.policies.find((p) => p.name === "triage")!.limitsText).toEqual({ rework: 0, time: "30m" }); // skipped whole: no pr in triage
  });

  test("an overlay may add goals that tighten (needs, on) and keep the producer", () => {
    const team = "overlays:\n  - goals:\n      second-review: { by: judge, on: code, needs: [tests], rework: builder }\n      pr: { needs: [second-review] }\n";
    const r = load({ team });
    expect(r.refusals).toEqual([]);
    expect(goalNames(r, "story")).toEqual([...STORY_ORDER.slice(0, 6), "second-review", ...STORY_ORDER.slice(6)]);
  });

  test("a static if picks policies at load: extends(), policy()", () => {
    const team = "overlays:\n  - if: policy(hotfix)\n    limits: { rework: 0 }\n  - if: [extends(pr-delivery), paths(src/**)]\n    goals:\n      x: { approve: owner, on: code }\n      ready: { needs: [x] }\n";
    const r = load({ team });
    expect(r.refusals).toEqual([]);
    expect(r.warnings).toEqual([]);
    const get = (n: string) => r.policies.find((p) => p.name === n)!;
    expect(get("hotfix").limitsText.rework).toBe(0);
    expect(get("story").limitsText.rework).toBe(2);
    expect(get("story").overlays[0]).toMatchObject({ state: "off", decided: [{ text: "policy(hotfix)", value: false }] });
    expect(get("triage").overlays[1]!.state).toBe("off");
    expect(get("story").graph!.goals.find((x) => x.name === "x")!.if).toEqual(["paths(src/**)"]);
  });
});

describe("precedence", () => {
  const issue = (labels: string[], assignee: string | null = "you") => ({ number: 1, title: "Add ok file", labels, assignee });

  test("hotfix beats story; unlabelled is triage; the wrong assignee matches nothing", () => {
    const r = load();
    expect(matchPolicy(r, issue(["flaiwheel", "hotfix"]), "you").winner).toBe("hotfix");
    expect(matchPolicy(r, issue(["flaiwheel"]), "you").winner).toBe("story");
    expect(matchPolicy(r, issue([]), "you").winner).toBe("triage");
    expect(matchPolicy(r, issue(["flaiwheel"], "someone-else"), "you").winner).toBeNull();
  });

  test("match report", () => {
    const r = load();
    const m = matchPolicy(r, issue(["flaiwheel", "hotfix"]), "you");
    expect(renderMatch(m, issue(["flaiwheel", "hotfix"]))).toBe(
      [
        'issue #1 "Add ok file" (labels flaiwheel, hotfix, assignee you)',
        "",
        "  story   ✓ labels flaiwheel, assignee owner (specificity 1)",
        "  hotfix  ✓ labels flaiwheel, hotfix, assignee owner (specificity 2)",
        "  triage  ✗ has labels (flaiwheel, hotfix)",
        "  epic    ✗ has label hotfix",
        "  slice   ✗ child-of starts only from a split",
        "",
        "-> hotfix (most specific; beats story)",
      ].join("\n"),
    );
  });

  test("a tie is a load error", () => {
    const r = load({
      policies: { "s2.yaml": "policy: story2\nextends: pr-delivery\nstarts: { issue: { labels: [other], assignee: owner } }\n" },
    });
    expect(codes(r)).toEqual(["precedence"]);
    expect(r.refusals[0]!.message).toBe(
      "story and story2 can start on the same issue with the same specificity (labels flaiwheel, assignee owner vs labels other, assignee owner)",
    );
  });
});

describe("explain", () => {
  function goldenBlock(): string {
    const md = readFileSync(join(import.meta.dir, "..", "..", "docs", "GOLDENS.md"), "utf8");
    const start = md.indexOf("$ flaiwheel policy explain story --paths migrations/001.sql\n");
    const end = md.indexOf("\n\n$ flaiwheel tick", start);
    expect(start).toBeGreaterThan(0);
    return md.slice(start, end).split("\n").slice(1).join("\n");
  }

  // GOLDENS.md was rewritten to the 2026-12-07 vision (ADR goals-not-capabilities) ahead of the code; this
  // assertion returns with the rebuild (NOTES.md, Code behind SPEC).
  test.skip("story --paths migrations/001.sql with the migrations overlay matches GOLDENS 15", () => {
    const r = load({ team: MIGRATIONS });
    const e = explainPolicy(r, "story", { paths: ["migrations/001.sql"], base: "main" });
    expect(e.ok).toBe(true);
    if (e.ok) expect(e.text).toBe(goldenBlock());
  });

  test("with --paths src/x.ts, migration-approved is off and ready is shown without it", () => {
    const e = explainPolicy(load({ team: MIGRATIONS }), "story", { paths: ["src/x.ts"] });
    if (!e.ok) throw new Error(e.error);
    const lines = e.text.split("\n");
    expect(lines.find((l) => l.startsWith("11"))).toContain("off (paths(migrations/**) ✗)");
    const ready = lines.findIndex((l) => l.startsWith("12"));
    expect(`${lines[ready]} ${lines[ready + 1]}`).not.toContain("migration-approved");
    expect(lines.at(-1)).toBe("overlays: team.yaml#1 applied (paths(migrations/**) ✗)");
  });

  test("triage: skipped overlay names its missing hook; unknown paths show the if", () => {
    const r = load({ team: MIGRATIONS });
    const t = explainPolicy(r, "triage");
    if (!t.ok) throw new Error(t.error);
    expect(t.text).toContain(" 2  labelled            door label                    on outcome                       receipt    triage");
    expect(t.text).toContain("done: labelled · limits: rework 0, time 30m");
    expect(t.text).toContain("wakes: tracker issue\n");
    expect(t.text.split("\n").at(-1)).toBe("overlays: team.yaml#1 skipped (missing hook code, ready)");
    const s = explainPolicy(r, "story");
    if (!s.ok) throw new Error(s.error);
    expect(s.text).toContain("if paths(migrations/**) ?; people last: after tests, review, description");
  });

  test("notes: an approval with rework shows both rework and people last", () => {
    // an overlay can't add rework (loosens), so a repo policy writes it
    const pol = "policy: careful\nextends: pr-delivery\nstarts: { issue: { labels: [flaiwheel, careful] } }\ngoals:\n  ready-approved: { approve: owner, on: code, needs: [pr], rework: builder }\n";
    const e = explainPolicy(load({ policies: { "careful.yaml": pol } }), "careful");
    if (!e.ok) throw new Error(e.error);
    const row = e.text.split("\n").find((l) => l.includes("ready-approved"))!;
    expect(row).toMatch(/ careful +rework builder, people last: after tests, review, description$/);
    // an observe goal with rework shows only the rework; one without shows the wait
    expect(e.text).toMatch(/comments .* rework builder\n/);
    expect(e.text).toMatch(/merged .* wait 3d\n/);
  });

  test("unknown and refused policies", () => {
    expect(explainPolicy(load(), "nope")).toEqual({ ok: false, error: "unknown policy nope" });
    const r = load({ team: "overlays:\n  - goals:\n      review: { run: tests }\n      pr: { needs: [review] }\n" });
    const e = explainPolicy(r, "story");
    expect(e.ok).toBe(false);
  });
});

describe("policy check report", () => {
  test("lists policies, refusals and warnings", () => {
    const ok = renderCheck(load());
    expect(ok.split("\n")[0]).toBe("policy check: 6 policies, 0 refusals, 0 warnings");
    expect(ok).toContain("story        12 goals · starts issue (labels flaiwheel, assignee owner) · overlays: none  (built-in story)");
    expect(ok.split("\n").at(-1)).toBe("ok");
    const bad = renderCheck(load({ team: "overlays:\n  - goals:\n      review: { run: tests }\n      pr: { needs: [review] }\n  - goals:\n      ready: { needs: [nothing-here] }\n" }));
    expect(bad).toContain("warnings:\n  [overlay-unused] team.yaml#2 applies to no policy");
    expect(bad).toContain("refused:\n  [producer-mismatch] pr-delivery: team.yaml#1 gives review the producer run tests, but it is by judge");
    expect(bad.split("\n").at(-1)).toBe("refused: fix the files above");
  });
});

describe("fan-out policies (experiment/fanout)", () => {
  /** The explain table's rows, a wrapped cell joined onto its row, runs of spaces as one. */
  function rows(text: string): string[] {
    const lines = text.split("\n");
    const start = lines.findIndex((l) => l.startsWith(" #  goal"));
    const out: string[] = [];
    for (const l of lines.slice(start + 1)) {
      if (l.trim() === "") break;
      if (/^\s*[0-9]+ /.test(l)) out.push(l.trim());
      else out[out.length - 1] += ` ${l.trim()}`;
    }
    return out.map((r) => r.replace(/\s+/g, " "));
  }

  function explained(policy: string, r = load()): string {
    const e = explainPolicy(r, policy);
    if (!e.ok) throw new Error(e.error);
    return e.text;
  }

  test("policy explain epic: the 13 rows of fanout-goals §1, and pr-delivery's description", () => {
    const text = explained("epic");
    expect(text.split("\n")[0]).toBe("epic (14 goals) from built-in pr-delivery, built-in story, built-in epic");
    expect(rows(text)).toEqual([
      "1 spec by writer/slice text epic",
      "2 spec-approved approve owner on spec (hash) decision story",
      "3 split door split on spec-approved receipt epic",
      "4 children observe children-merged needs split fact epic rework writer/slice",
      "5 code observe integrated-tree needs children code epic",
      "6 tests run tests on code (tree) decision pr-delivery rework builder",
      "7 review by judge on code (diff), needs tests decision pr-delivery rework builder",
      "8 description by writer/pr on code (diff), needs review text pr-delivery",
      "9 pr door open-pr on description (hash), needs receipt pr-delivery rework builder review; implied: head",
      "10 up-to-date door update-branch on base, needs pr; implied: tree receipt pr-delivery rework builder",
      "11 comments observe pr-comments-resolved needs pr fact pr-delivery rework builder",
      "12 ready-approved approve owner on code (diff), needs pr decision pr-delivery people last: after tests, review, description",
      "13 ready door mark-ready needs ready-approved, up-to-date, receipt pr-delivery comments",
      "14 merged observe pr-merged needs ready fact pr-delivery wait 3d",
    ]);
    expect(text).toContain("done: merged · limits: rework 2, time 60m, wait 3d");
  });

  test("policy explain slice: 9 rows, done landed, without drops 3 of 10 with no warning", () => {
    const r = load();
    expect(r.warnings).toEqual([]);
    const text = explained("slice", r);
    expect(rows(text)).toEqual([
      "1 deps observe deps-merged fact slice",
      "2 code by builder needs deps code slice",
      "3 tests run tests on code (tree) decision pr-delivery rework builder",
      "4 review by judge on code (diff), needs tests decision pr-delivery rework builder",
      "5 description by writer/pr on code (diff), needs review text pr-delivery",
      "6 pr door open-pr on description (hash), needs receipt pr-delivery rework builder review; implied: head",
      "7 up-to-date door update-branch on base, needs pr; implied: tree receipt pr-delivery rework builder",
      "8 comments observe pr-comments-resolved needs pr fact pr-delivery rework builder",
      "9 landed door merge-into-parent needs review, up-to-date, receipt slice rework builder comments; implied: tree",
    ]);
    expect(text).toContain("done: landed · limits: rework 2, time 60m, wait 3d");
    expect(graphOf(r, "slice").starts).toEqual({ "child-of": { parent: "epic" } });
  });

  test("slice with team overlays migrations+auth: migrations skipped (no goal ready), auth applies", () => {
    const AUTH = "  - if: paths(auth/**)\n    goals:\n      auth-review: { by: judge/security, on: code, needs: [tests], rework: builder }\n      pr: { needs: [auth-review] }\n";
    const r = load({ team: `${MIGRATIONS}${AUTH}` });
    expect(r.refusals).toEqual([]);
    const slice = r.policies.find((p) => p.name === "slice")!;
    expect(slice.overlays.map((o) => [o.label, o.state])).toEqual([
      ["team.yaml#1", "skipped"],
      ["team.yaml#2", "applied"],
    ]);
    expect(graphOf(r, "slice").goals.map((g) => g.name)).toContain("auth-review");
    expect(graphOf(r, "slice").goals.map((g) => g.name)).not.toContain("migration-approved");
    const epic = r.policies.find((p) => p.name === "epic")!;
    expect(epic.overlays.map((o) => o.state)).toEqual(["applied", "applied"]);
  });

  test("epic beats story for labels [flaiwheel, epic]; story still wins for [flaiwheel]", () => {
    const r = load();
    const issue = (labels: string[]) => ({ number: 1, title: "t", labels, assignee: "you" });
    expect(matchPolicy(r, issue(["flaiwheel", "epic"]), "you").winner).toBe("epic");
    expect(matchPolicy(r, issue(["flaiwheel"]), "you").winner).toBe("story");
    // except: [hotfix] keeps epic and hotfix apart (SPEC §4.2 precedence; NOTES)
    expect(matchPolicy(r, issue(["flaiwheel", "hotfix", "epic"]), "you").winner).toBe("hotfix");
  });

  test("defaultSkillOf: writer/slice → flaiwheel-slice, judge/security → review-security", () => {
    expect(defaultSkillOf("writer/slice")).toBe("flaiwheel-slice");
    expect(defaultSkillOf("judge/security")).toBe("review-security");
    expect(defaultSkillOf("writer")).toBe("flaiwheel-spec");
    expect(defaultSkillOf("builder/fast")).toBe("flaiwheel-fast");
  });
});
