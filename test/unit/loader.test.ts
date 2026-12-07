import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { explainPolicy, matchPolicy, recordedAt, renderCheck, renderMatch } from "../../src/loader/index.ts";
import { FlatGraph, validateEntry } from "../../src/schema/index.ts";
import { codes, goalNames, graphOf, HOME_STORY_MIGRATIONS, load, REPO } from "../helpers/load.ts";

const STORY_ORDER = ["spec", "spec-approved", "code", "tests", "review", "description", "pr", "up-to-date", "comments", "ready-approved", "ready", "merged"];

/** A home policy with no parent: `goals` lines, done [last]. */
const solo = (goals: string, extra = "") => `policy: p\nstarts: { issue: { labels: [p] } }\ngoals:\n${goals}\ndone: [last]\n${extra}`;

function only(policies: Record<string, string>, repo?: string) {
  return load({ builtins: false, policies, ...(repo !== undefined ? { repo } : {}) });
}

describe("built-ins (SPEC §4.3)", () => {
  test("load without refusals or warnings", () => {
    const r = load();
    expect(r.refusals).toEqual([]);
    expect(r.warnings).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.policies.map((p) => [p.name, p.base, p.source])).toEqual([
      ["pr-delivery", true, "built-in pr-delivery"],
      ["story", false, "built-in story"],
      ["hotfix", false, "built-in hotfix"],
      ["triage", false, "built-in triage"],
    ]);
  });

  test("graph order for story is the spec's", () => {
    expect(goalNames(load(), "story")).toEqual(STORY_ORDER);
  });

  test("pr-delivery, hotfix and triage flatten", () => {
    const r = load();
    expect(goalNames(r, "pr-delivery")).toEqual(STORY_ORDER.slice(2));
    expect(goalNames(r, "hotfix")).toEqual(STORY_ORDER.slice(2));
    expect(goalNames(r, "triage")).toEqual(["answer", "comment"]);
    const h = graphOf(r, "hotfix");
    expect(h.limits).toEqual({ rework: 1, time: 1_800_000, wait: 259_200_000 });
    expect(h.starts).toEqual({ issue: { labels: ["flaiwheel", "hotfix"], assignee: "owner" } });
    const t = graphOf(r, "triage");
    expect(t.goals).toEqual([
      { name: "answer", keyword: "by", target: "writer", delivers: { files: ["comment.md"] }, on: [], needs: [], source: "built-in triage" },
      { name: "comment", keyword: "door", target: "comment", on: ["answer"], needs: [], source: "built-in triage" },
    ]);
    expect(t.limits).toEqual({ rework: 0, time: 1_800_000 });
    expect(t.extends).toEqual([]);
  });

  test("story's goals carry keyword, target, delivers, skills as written", () => {
    const g = graphOf(load(), "story");
    const by = (n: string) => g.goals.find((x) => x.name === n)!;
    expect(by("spec")).toEqual({ name: "spec", keyword: "by", target: "writer", delivers: { files: ["spec.md"] }, skills: ["flaiwheel-spec"], on: [], needs: [], source: "built-in story" });
    expect(by("code")).toEqual({ name: "code", keyword: "by", target: "coder", delivers: { commits: true }, skills: ["flaiwheel-build"], on: ["spec-approved"], needs: [], source: "built-in story" });
    expect(by("review")).toMatchObject({ keyword: "by", target: "reviewer", delivers: { findings: true }, on: ["code"], needs: ["tests"], rework: "code", source: "built-in pr-delivery" });
    expect(by("tests")).toMatchObject({ keyword: "check", target: "tests", on: ["code"], rework: "code" });
    expect(by("ready-approved")).toMatchObject({ keyword: "approve", target: "owner", peopleLast: ["tests", "review", "description"] });
    expect(by("spec-approved").peopleLast).toBeUndefined();
  });

  test("the flat graph validates and pins in issue.started", () => {
    const g = graphOf(load(), "story");
    expect(FlatGraph.parse(g)).toEqual(g);
    expect(g.limits).toEqual({ rework: 2, time: 3_600_000, wait: 259_200_000 });
    expect(g.extends).toEqual(["pr-delivery"]);
    expect(g.starts).toEqual({ issue: { labels: ["flaiwheel"], assignee: "owner" } });
    expect(g.sources).toEqual(["built-in pr-delivery", "built-in story"]);
    const entry = {
      v: 1, seq: 1, id: "issue-1:1", at: "2026-12-04T00:00:00.000Z", issue: "issue-1", author: "runtime",
      kind: "issue.started", data: { policy: "story", graph: JSON.parse(JSON.stringify(g)), number: 1, title: "Add ok file", owner: "you" },
    };
    const v = validateEntry(entry);
    expect(v.ok ? "ok" : v.error).toBe("ok");
  });
});

describe("a home policy (SPEC §4.2 step 1)", () => {
  test("replacing and extending its built-in: SPEC §4.3's example", () => {
    const r = load({ policies: { "story.yaml": HOME_STORY_MIGRATIONS } });
    expect(r.refusals).toEqual([]);
    expect(r.warnings).toEqual([]);
    expect(r.policies.map((p) => [p.name, p.source])).toEqual([
      ["pr-delivery", "built-in pr-delivery"],
      ["story", ".flaiwheel/policies/story.yaml"],
      ["hotfix", "built-in hotfix"],
      ["triage", "built-in triage"],
    ]);
    const g = graphOf(r, "story");
    expect(g.goals.map((x) => x.name)).toEqual([...STORY_ORDER.slice(0, 10), "migration-approved", "ready", "merged"]);
    expect(g.extends).toEqual(["story", "pr-delivery"]);
    expect(g.sources).toEqual(["built-in pr-delivery", "built-in story", ".flaiwheel/policies/story.yaml"]);
    // starts inherited from the built-in; limits keys merge
    expect(g.starts).toEqual({ issue: { labels: ["flaiwheel"], assignee: "owner" } });
    expect(g.limits).toEqual({ rework: 1, time: 3_600_000, wait: 259_200_000 });
    const ma = g.goals.find((x) => x.name === "migration-approved")!;
    expect(ma).toEqual({
      name: "migration-approved", keyword: "approve", target: "owner", on: ["code"], needs: [], if: ["paths(migrations/**)"],
      source: ".flaiwheel/policies/story.yaml", peopleLast: ["tests", "review", "description"],
    });
    expect(g.goals.find((x) => x.name === "ready")).toMatchObject({ needs: ["ready-approved", "up-to-date", "comments", "migration-approved"], source: ".flaiwheel/policies/story.yaml" });
  });

  test("with only limits, it starts on the same issues as the built-in (GOLDENS reading)", () => {
    const r = load({ policies: { "story.yaml": "policy: story\nextends: story\nlimits: { rework: 1 }\n" } });
    expect(r.refusals).toEqual([]);
    expect(graphOf(r, "story").starts).toEqual({ issue: { labels: ["flaiwheel"], assignee: "owner" } });
    expect(goalNames(r, "story")).toEqual(STORY_ORDER);
    const issue = { number: 1, title: "x", labels: ["flaiwheel"], assignee: "you" };
    expect(matchPolicy(r, issue, "you").winner).toBe("story");
  });

  test("without extends, a home policy of a built-in's name replaces it whole", () => {
    const r = load({ policies: { "triage.yaml": "policy: triage\nstarts: { issue: { unlabelled: true } }\ngoals:\n  answer: { by: writer, files: [reply.md] }\ndone: [answer]\n" } });
    expect(r.refusals).toEqual([]);
    expect(goalNames(r, "triage")).toEqual(["answer"]);
    expect(graphOf(r, "triage").extends).toEqual([]);
  });

  test("a goal entry replaces the built-in's whole, in its position", () => {
    const r = load({ policies: { "story.yaml": "policy: story\nextends: story\ngoals:\n  review: { by: reviewer, findings: true, on: code, needs: [tests], rework: code }\n" } });
    expect(r.refusals).toEqual([]);
    const g = graphOf(r, "story");
    expect(g.goals.map((x) => x.name)).toEqual(STORY_ORDER);
    expect(g.goals.find((x) => x.name === "review")).toEqual({
      name: "review", keyword: "by", target: "reviewer", delivers: { findings: true }, on: ["code"], needs: ["tests"], rework: "code", source: ".flaiwheel/policies/story.yaml",
    });
  });

  test("a new home policy extends a built-in by name; another home policy extends the replaced one", () => {
    const r = load({
      policies: {
        "story.yaml": "policy: story\nextends: story\nlimits: { rework: 1 }\n",
        "docs.yaml": "policy: docs\nextends: story\nstarts: { issue: { labels: [flaiwheel, docs, extra], assignee: owner } }\n",
      },
    });
    expect(r.refusals).toEqual([]);
    const g = graphOf(r, "docs");
    expect(g.extends).toEqual(["story", "story", "pr-delivery"]);
    expect(g.limits.rework).toBe(1);
    expect(r.policies.map((p) => p.name)).toEqual(["pr-delivery", "story", "hotfix", "triage", "docs"]);
  });

  test("two home policies with one name are a load error", () => {
    const r = load({ policies: { "a.yaml": "policy: story\nextends: story\n", "b.yaml": "policy: story\nextends: story\n" } });
    expect(codes(r)).toEqual(["duplicate-policy"]);
    expect(r.refusals[0]!.message).toBe("story: defined twice in the home (.flaiwheel/policies/a.yaml, .flaiwheel/policies/b.yaml)");
  });

  test("extends its own name with no built-in of that name", () => {
    const r = only({ "x.yaml": "policy: x\nextends: x\n" });
    expect(codes(r)).toEqual(["extends"]);
    expect(r.refusals[0]!.message).toBe("x (.flaiwheel/policies/x.yaml): extends itself, and there is no built-in x");
  });
});

describe("extends and without (SPEC §4.2 step 2)", () => {
  test("a new goal comes after the parent's; done, if inherited", () => {
    const r = load({ policies: { "s.yaml": "policy: s\nextends: story\nstarts: { issue: { labels: [s, t, u] } }\ngoals:\n  extra: { check: tests, on: code }\n  merged: { observe: pr-merged, needs: [ready, extra] }\n" } });
    expect(r.refusals).toEqual([]);
    const g = graphOf(r, "s");
    expect(g.goals.map((x) => x.name)).toEqual([...STORY_ORDER.slice(0, 11), "extra", "merged"]);
    expect(g.done).toEqual(["merged"]);
  });

  test("without removes goals and the references to them", () => {
    const r = load({ policies: { "q.yaml": "policy: q\nextends: pr-delivery\nstarts: { issue: { labels: [q, r, s] } }\nwithout: [comments]\n" } });
    expect(r.refusals).toEqual([]);
    expect(r.warnings).toEqual([]);
    const g = graphOf(r, "q");
    expect(g.goals.map((x) => x.name)).not.toContain("comments");
    expect(g.goals.find((x) => x.name === "ready")!.needs).toEqual(["ready-approved", "up-to-date"]);
  });

  test("warning: without removes more than a third of the parent", () => {
    const r = load({
      policies: { "q.yaml": "policy: q\nextends: pr-delivery\nstarts: { issue: { labels: [q, r, s] } }\nwithout: [comments, up-to-date, ready-approved, description]\ngoals:\n  pr: { door: open-pr, needs: [review], rework: code }\n  ready: { door: mark-ready, needs: [pr] }\n" },
    });
    expect(r.refusals).toEqual([]);
    expect(r.warnings.map((w) => w.code)).toEqual(["without-third"]);
    expect(r.warnings[0]!.message).toBe("q (.flaiwheel/policies/q.yaml): without removes 4 of pr-delivery's 10 goals (more than a third)");
  });

  test("refusals: unknown parent, extends cycle, without of an unknown goal, without without extends", () => {
    expect(codes(only({ "a.yaml": "policy: a\nextends: nope\n" }))).toEqual(["extends"]);
    const cyc = only({ "a.yaml": "policy: a\nextends: b\n", "b.yaml": "policy: b\nextends: a\n" });
    expect(codes(cyc)).toEqual(["extends", "extends"]);
    expect(cyc.refusals[0]!.message).toBe("a (.flaiwheel/policies/a.yaml): extends cycle: .flaiwheel/policies/a.yaml -> .flaiwheel/policies/b.yaml -> .flaiwheel/policies/a.yaml");
    expect(codes(load({ policies: { "q.yaml": "policy: q\nextends: pr-delivery\nwithout: [nope]\n" } }))).toEqual(["without"]);
    expect(codes(only({ "p.yaml": solo("  last: { check: tests }", "without: [x]") }))).toEqual(["without"]);
  });

  test("a child of a refused policy is refused", () => {
    const r = only({ "a.yaml": solo("  last: { check: nope }").replace("policy: p", "policy: a"), "b.yaml": "policy: b\nextends: a\nstarts: { issue: { labels: [b] } }\n" });
    expect(r.policies.map((p) => [p.name, p.refused])).toEqual([["a", true], ["b", true]]);
    expect(codes(r)).toEqual(["unknown-check", "unknown-check"]);
  });
});

describe("refusals (SPEC §4.2 step 3)", () => {
  test("none or two keywords", () => {
    const r = only({ "p.yaml": solo("  last: { on: [] }\n  two: { check: tests, door: open-pr }") });
    expect(codes(r)).toEqual(["keywords", "keywords"]);
    expect(r.refusals[0]!.message).toBe(".flaiwheel/policies/p.yaml: goal last has no keyword; a goal has exactly one of by, check, door, observe, approve");
    expect(r.refusals[1]!.message).toContain("goal two has 2 keywords (check, door)");
  });

  test("a cycle", () => {
    const r = only({ "p.yaml": solo("  a: { check: tests, needs: [last] }\n  last: { check: tests, needs: [a] }") });
    expect(codes(r)).toEqual(["cycle"]);
    expect(r.refusals[0]!.message).toBe("p (.flaiwheel/policies/p.yaml): cycle: a -> last -> a");
  });

  test("a dangling goal", () => {
    const r = only({ "p.yaml": solo("  orphan: { check: tests }\n  last: { check: tests }") });
    expect(codes(r)).toEqual(["dangling"]);
    expect(r.refusals[0]!.message).toBe("p: goal orphan (.flaiwheel/policies/p.yaml): dangling: nothing needs it and no done goal reaches it");
  });

  test("description dangles when pr is redefined on nothing", () => {
    const r = load({ policies: { "story.yaml": "policy: story\nextends: story\ngoals:\n  pr: { door: open-pr, needs: [review], rework: code }\n" } });
    expect(codes(r)).toEqual(["dangling"]);
    expect(r.refusals[0]).toMatchObject({ policy: "story", goal: "description", file: "built-in pr-delivery" });
    // dropping it with without is fine
    const ok = load({ policies: { "story.yaml": "policy: story\nextends: story\nwithout: [description]\ngoals:\n  pr: { door: open-pr, needs: [review], rework: code }\n" } });
    expect(ok.refusals).toEqual([]);
  });

  test("a by: goal that delivers nothing, or commits and findings together", () => {
    const r = only({ "p.yaml": solo("  a: { by: coder }\n  last: { by: coder, commits: true, findings: true, needs: [a] }") });
    expect(codes(r)).toEqual(["delivers-nothing", "commits-and-findings"]);
    expect(r.refusals[0]!.message).toBe("p: goal a (.flaiwheel/policies/p.yaml): delivers nothing; a by: goal has commits: true, findings: true or files:");
  });

  test("files: not a list of file names", () => {
    expect(codes(only({ "p.yaml": solo("  last: { by: writer, files: spec.md }") }))).toEqual(["files-not-list"]);
    expect(codes(only({ "p.yaml": solo("  last: { by: writer, files: [] }") }))).toEqual(["files-not-list"]);
    expect(codes(only({ "p.yaml": solo("  last: { by: writer, files: [a/b.md, 3] }") }))).toEqual(["files-not-list"]);
    const ok = only({ "p.yaml": solo("  last: { by: writer, commits: true, files: [notes.md, shot.png] }") });
    expect(ok.refusals).toEqual([]);
    expect(graphOf(ok, "p").goals[0]!.delivers).toEqual({ commits: true, files: ["notes.md", "shot.png"] });
  });

  test("by-only keys on another keyword; with: on a by: goal", () => {
    const r = only({ "p.yaml": solo("  a: { by: coder, commits: true, with: { x: 1 } }\n  last: { check: tests, needs: [a], skills: [s], do: hi }") });
    expect(codes(r)).toEqual(["with-on-by", "by-only-key"]);
    expect(r.refusals[0]!.message).toBe("p: goal a (.flaiwheel/policies/p.yaml): with: is refused on a by: goal (x)");
    expect(r.refusals[1]!.message).toBe("p: goal last (.flaiwheel/policies/p.yaml): skills, do are only for a by: goal, not check:");
  });

  test("skills are never checked", () => {
    expect(only({ "p.yaml": solo("  last: { by: coder, commits: true, skills: [no-such-skill], do: anything }") }).refusals).toEqual([]);
  });

  test("an unknown door, observe entry, check, or with: key", () => {
    const r = only({
      "p.yaml": solo(
        "  a: { door: nope }\n  b: { observe: nope }\n  c: { check: nope }\n  d: { door: open-pr, on: w, with: { forbid: [x], nope: 1 } }\n  w: { by: writer, files: [pr.md] }\n  e: { observe: pr-merged, with: { x: 1 } }\n  last: { approve: owner, needs: [a, b, c, d, e] }",
      ),
    });
    expect(codes(r)).toEqual(["unknown-door", "unknown-observe", "unknown-check", "unknown-with", "unknown-with"]);
    expect(r.refusals[2]!.message).toBe("p: goal c (.flaiwheel/policies/p.yaml): unknown check nope (repo.yaml checks: tests)");
  });

  test("an on: naming a goal this goal can't be recorded at (SPEC §5)", () => {
    const r = only({
      "p.yaml": solo(
        "  code: { by: coder, commits: true }\n  text: { by: writer, files: [a.md] }\n  t: { check: tests, on: text }\n  pr: { door: open-pr, on: code }\n  up: { door: update-branch, on: [base, code] }\n  w: { by: writer, files: [b.md], on: text }\n  o: { observe: pr-merged, on: code }\n  bad-base: { check: tests, on: base }\n  last: { approve: owner, on: [code, text], needs: [t, pr, up, w, o, bad-base] }",
      ),
    });
    expect(r.refusals.map((x) => `${x.code} ${x.goal}`)).toEqual(["on-kind t", "on-kind pr", "on-kind w", "on-kind o", "on-kind bad-base"]);
    expect(r.refusals[1]!.message).toBe("p: goal pr (.flaiwheel/policies/p.yaml): door open-pr can't be on: code, which makes code");
    expect(r.refusals[4]!.message).toBe("p: goal bad-base (.flaiwheel/policies/p.yaml): check tests can't be on: base");
  });

  test("recorded-at table (SPEC §5)", () => {
    const code = { keyword: "by" as const, target: "coder", delivers: { commits: true as const } };
    const text = { keyword: "by" as const, target: "writer", delivers: { files: ["a.md"] } };
    const dec = { keyword: "approve" as const, target: "owner" };
    expect(recordedAt(text, code)).toBe("diff");
    expect(recordedAt({ keyword: "by", target: "r", delivers: { findings: true } }, code)).toBe("diff");
    expect(recordedAt({ keyword: "check", target: "tests" }, code)).toBe("tree");
    expect(recordedAt(dec, code)).toBe("diff");
    expect(recordedAt(dec, text)).toBe("hash");
    expect(recordedAt({ keyword: "door", target: "open-pr" }, text)).toBe("hash");
    expect(recordedAt({ keyword: "door", target: "update-branch" }, "base")).toBe("base");
    expect(recordedAt({ keyword: "door", target: "update-branch" }, code)).toBe("tree");
    expect(recordedAt({ keyword: "door", target: "comment" }, text)).toBe("hash");
    expect(recordedAt(code, dec)).toBe("whole");
    expect(recordedAt(code, text)).toBe("hash");
    expect(recordedAt({ keyword: "observe", target: "pr-merged" }, code)).toBeNull();
  });

  test("rework: a commits goal, or the goal that makes what the failed goal is on:", () => {
    const r = only({
      "p.yaml": solo(
        "  spec: { by: writer, files: [spec.md] }\n  ok1: { approve: owner, on: spec, rework: spec }\n  code: { by: coder, commits: true, on: ok1 }\n  t: { check: tests, on: code, rework: code }\n  bad1: { check: tests, on: code, rework: spec }\n  bad2: { check: tests, on: code, rework: ok1 }\n  last: { approve: owner, on: code, needs: [t, bad1, bad2] }",
      ),
    });
    expect(r.refusals.map((x) => `${x.code} ${x.goal}`)).toEqual(["rework bad1", "rework bad2"]);
    expect(r.refusals[0]!.message).toBe("p: goal bad1 (.flaiwheel/policies/p.yaml): rework: spec neither has commits: true nor makes what bad1 is on: (code)");
    expect(r.refusals[1]!.message).toBe("p: goal bad2 (.flaiwheel/policies/p.yaml): rework: ok1 is approve owner; a rework goal is a by: goal");
  });

  test("names that point nowhere: on, needs, rework, done", () => {
    const r = only({ "p.yaml": solo("  last: { check: tests, on: x, needs: [y], rework: z }", "").replace("done: [last]", "done: [last, w]") });
    expect(codes(r)).toEqual(["unknown-goal", "unknown-goal", "unknown-goal", "unknown-goal"]);
  });

  test("bad starts params and bad if: expressions", () => {
    expect(codes(only({ "p.yaml": solo("  last: { check: tests }").replace("labels: [p]", "nope: 1") }))).toEqual(["starts"]);
    expect(codes(only({ "p.yaml": solo("  last: { check: tests, if: nope(x) }") }))).toEqual(["if"]);
    expect(codes(only({ "p.yaml": solo("  last: { check: tests }", "if: paths(a) or paths(b)") }))).toEqual(["if"]);
  });

  test("a file that doesn't parse; repo.yaml refused", () => {
    expect(codes(only({ "p.yaml": "policy: [" }))).toEqual(["parse"]);
    const r = load({ repo: "checks: {}\n" });
    expect(codes(r)[0]).toBe("parse");
    expect(r.repo).toBeUndefined();
  });

  test("executor errors refuse the graph", () => {
    const repo = (executors: string) => `owner: you\nchecks: { tests: sh test.sh }\nexecutors:\n${executors}`;
    const p = { "p.yaml": solo("  last: { by: coder, commits: true }") };
    expect(codes(only(p, repo("  writer: { harness: scripted }\n")))).toEqual(["no-executor"]);
    expect(only(p, repo("  writer: { harness: scripted }\n")).refusals[0]!.message).toBe(
      "p: goal last (.flaiwheel/policies/p.yaml): by: coder resolves to no executor (not defined and no default)",
    );
    expect(codes(only(p, repo("  coder: [a, nope]\n  a: { harness: scripted }\n")))).toEqual(["unknown-executor"]);
    expect(codes(only(p, repo("  coder: b\n  b: [coder]\n")))).toEqual(["executor-loop"]);
    expect(only(p, repo("  default: { harness: claude, model: sonnet }\n")).refusals).toEqual([]);
  });
});

describe("warnings (SPEC §4.2 step 4)", () => {
  test("on: x and needs: [x] both written", () => {
    const r = only({ "p.yaml": solo("  a: { by: coder, commits: true }\n  last: { check: tests, on: a, needs: [a] }") });
    expect(r.refusals).toEqual([]);
    expect(r.warnings.map((w) => w.message)).toEqual(["p: goal last (.flaiwheel/policies/p.yaml): writes both on: a and needs: [a]"]);
  });
});

describe("precedence (SPEC §4.2)", () => {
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
    const text = renderMatch(matchPolicy(r, issue(["flaiwheel", "hotfix"]), "you"), issue(["flaiwheel", "hotfix"]));
    const lines = text.split("\n");
    expect(lines[0]).toBe('issue #1 "Add ok file" (labels flaiwheel, hotfix, assignee you)');
    expect(lines.filter((l) => l.startsWith("  ")).map((l) => l.trim().split(/\s+/).slice(0, 2).join(" "))).toEqual(["story ✓", "hotfix ✓", "triage ✗"]);
    expect(lines.at(-1)).toBe("-> hotfix (most specific; beats story)");
  });

  test("a tie is a load error", () => {
    const r = load({ policies: { "s2.yaml": "policy: story2\nextends: pr-delivery\nstarts: { issue: { labels: [other], assignee: owner } }\n" } });
    expect(codes(r)).toEqual(["precedence"]);
    expect(r.refusals[0]!.message).toMatch(/^story and story2 can start on the same issue with the same specificity \(/);
  });

  test("a home story with no starts doesn't tie with the built-in it replaced", () => {
    expect(load({ policies: { "story.yaml": HOME_STORY_MIGRATIONS } }).refusals).toEqual([]);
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
  const GOLDEN_HOME = "policy: story\nextends: story\ngoals:\n  migration-approved: { approve: owner, on: code, if: paths(migrations/**) }\n  ready: { door: mark-ready, needs: [ready-approved, up-to-date, comments, migration-approved] }\n";

  test("story --paths migrations/001.sql with the home policy matches GOLDENS 15", () => {
    const e = explainPolicy(load({ policies: { "story.yaml": GOLDEN_HOME } }), "story", { paths: ["migrations/001.sql"], base: "main" });
    if (!e.ok) throw new Error(e.error);
    expect(e.text).toBe(goldenBlock());
  });

  test("with --paths src/x.ts, migration-approved is off and ready is shown without it", () => {
    const e = explainPolicy(load({ policies: { "story.yaml": GOLDEN_HOME } }), "story", { paths: ["src/x.ts"] });
    if (!e.ok) throw new Error(e.error);
    const lines = e.text.split("\n");
    expect(lines.find((l) => l.startsWith("11"))).toContain("off (paths(migrations/**) ✗)");
    const ready = lines.findIndex((l) => l.startsWith("12"));
    expect(`${lines[ready]} ${lines[ready + 1]}`).not.toContain("migration-approved");
  });

  test("triage", () => {
    const e = explainPolicy(load(), "triage");
    if (!e.ok) throw new Error(e.error);
    expect(e.text).toContain("triage (2 goals) from built-in triage\n");
    expect(e.text).toMatch(/ 1 {2}answer +by writer: comment\.md +text +built-in triage\n/);
    expect(e.text).toMatch(/ 2 {2}comment +door comment +on answer \(hash\) +receipt +built-in triage\n/);
    expect(e.text).toContain("done: comment · limits: rework 0, time 30m\nwakes: tracker issue");
  });

  test("unknown and refused policies", () => {
    expect(explainPolicy(load(), "nope")).toEqual({ ok: false, error: "unknown policy nope" });
    const e = explainPolicy(load({ repo: REPO.replace("tests: sh test.sh", "lint: x") }), "story");
    expect(e.ok).toBe(false);
  });
});

describe("policy check report", () => {
  test("lists policies, refusals and warnings", () => {
    const ok = renderCheck(load());
    expect(ok.split("\n")[0]).toBe("policy check: 4 policies, 0 refusals, 0 warnings");
    expect(ok).toContain("story        12 goals · starts issue (");
    expect(ok).toContain("(built-in story)");
    expect(ok).not.toContain("overlay");
    expect(ok.split("\n").at(-1)).toBe("ok");
    const bad = renderCheck(load({ policies: { "story.yaml": "policy: story\nextends: story\ngoals:\n  pr: { door: open-pr, needs: [review], rework: code }\n" } }));
    expect(bad).toContain("refused:\n  [dangling] story: goal description (built-in pr-delivery): dangling");
    expect(bad.split("\n").at(-1)).toBe("refused: fix the files above");
  });
});
