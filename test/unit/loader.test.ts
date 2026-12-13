import { describe, expect, test } from "bun:test";
import { effectiveRedoWhen, matchPolicy, oldSyntaxKeys, renderCheck, renderMatch } from "../../src/loader/index.ts";
import { FlatGraph, validateEntry } from "../../src/schema/index.ts";
import { builtinText, codes, editedCopy, goalNames, graphOf, HOME_STORY_MIGRATIONS, load, REPO } from "../helpers/load.ts";

const STORY_ORDER = ["spec", "spec-approved", "code", "tests", "review", "description", "pr", "up-to-date", "comments", "ready-approved", "ready", "merged"];
const HOTFIX_ORDER = STORY_ORDER.slice(2);

/** A home policy: `goals` lines (each `  name: {...}`), done [last]. */
const solo = (goals: string, extra = "") => `policy: p\nstarts: { issue: { labels: [p] } }\ngoals:\n${goals}\ndone: [last]\n${extra}`;

function only(policies: Record<string, string>, repo?: string) {
  return load({ builtins: false, policies, ...(repo !== undefined ? { repo } : {}) });
}

/** The refusals as `code goal`. */
const refs = (r: ReturnType<typeof load>) => r.refusals.map((x) => `${x.code} ${x.goal ?? "-"}`);

describe("built-ins (SPEC §4.3)", () => {
  test("load without refusals or warnings: story, hotfix, triage; no pr-delivery", () => {
    const r = load();
    expect(r.refusals).toEqual([]);
    expect(r.warnings).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.policies.map((p) => [p.name, p.source])).toEqual([
      ["story", "built-in story"],
      ["hotfix", "built-in hotfix"],
      ["triage", "built-in triage"],
    ]);
  });

  test("graph order for story and hotfix is the spec's", () => {
    const r = load();
    expect(goalNames(r, "story")).toEqual(STORY_ORDER);
    expect(goalNames(r, "hotfix")).toEqual(HOTFIX_ORDER);
    expect(goalNames(r, "triage")).toEqual(["answer", "comment"]);
  });

  test("story's goals: kind, target, make, requires, effective redo-when, if-fails, skills", () => {
    const g = graphOf(load(), "story");
    const by = (n: string) => g.goals.find((x) => x.name === n)!;
    expect(by("spec")).toEqual({ name: "spec", kind: "ai", target: "writer", make: ["spec.md"], requires: [], redoWhen: [], skills: ["flaiwheel-spec"] });
    expect(by("spec-approved")).toEqual({ name: "spec-approved", kind: "approval", target: "$owner", requires: ["spec"], redoWhen: ["spec"] });
    expect(by("code")).toEqual({
      name: "code", kind: "ai", target: "coder", make: ["$code"], requires: ["spec-approved"], redoWhen: ["spec-approved"], skills: ["flaiwheel-build"],
    });
    expect(by("tests")).toEqual({ name: "tests", kind: "check", target: "tests", requires: ["code"], redoWhen: ["$files"], ifFails: "code" });
    expect(by("review")).toEqual({
      name: "review", kind: "ai", target: "reviewer", make: ["$findings"], requires: ["tests"], redoWhen: ["$change"], ifFails: "code", skills: ["flaiwheel-review"],
    });
    expect(by("description")).toMatchObject({ kind: "ai", make: ["pr.md"], requires: ["review"], redoWhen: ["$change"] });
    expect(by("pr")).toEqual({ name: "pr", kind: "action", target: "open-pr", requires: ["description"], redoWhen: ["description", "$branch"], ifFails: "code" });
    expect(by("up-to-date")).toEqual({ name: "up-to-date", kind: "action", target: "update-branch", requires: ["pr"], redoWhen: ["$main", "$files"], ifFails: "code" });
    expect(by("comments")).toEqual({ name: "comments", kind: "wait", target: "pr-comments-resolved", requires: ["pr"], redoWhen: [], ifFails: "code" });
    expect(by("ready-approved")).toEqual({
      name: "ready-approved", kind: "approval", target: "$owner", requires: ["pr"], redoWhen: ["$change"], peopleLast: ["tests", "review", "description"],
    });
    expect(by("ready")).toEqual({ name: "ready", kind: "action", target: "mark-ready", requires: ["ready-approved", "up-to-date", "comments"], redoWhen: [] });
    expect(by("merged")).toEqual({ name: "merged", kind: "wait", target: "pr-merged", requires: ["ready"], redoWhen: [] });
  });

  test("hotfix: code requires nothing and has no redo-when; its own starts and limits", () => {
    const h = graphOf(load(), "hotfix");
    expect(h.goals[0]).toEqual({ name: "code", kind: "ai", target: "coder", make: ["$code"], requires: [], redoWhen: [], skills: ["flaiwheel-build"] });
    expect(h.limits).toEqual({ rework: 1, time: 1_800_000, wait: 259_200_000 });
    expect(h.starts).toEqual({ issue: { labels: ["flaiwheel", "hotfix"], assignee: "$owner" } });
  });

  test("story and hotfix keep their shared goals identical", () => {
    const goalLines = (name: string) => new Map(builtinText(name).split("\n").filter((l) => /^ {2}[a-z]/.test(l)).map((l) => [l.split(":")[0]!.trim(), l]));
    const story = goalLines("story");
    const hotfix = goalLines("hotfix");
    expect([...hotfix.keys()]).toEqual(HOTFIX_ORDER);
    for (const [name, line] of hotfix) {
      if (name === "code") continue;
      expect(line).toBe(story.get(name)!);
    }
    expect(hotfix.get("code")).toBe("  code:           { make: $code, by: coder, skills: [flaiwheel-build] }");
    const tail = (name: string) => builtinText(name).split("\n").filter((l) => l.startsWith("done:"));
    expect(tail("hotfix")).toEqual(tail("story"));
    const r = load();
    const s = graphOf(r, "story").goals.filter((g) => g.name !== "code" && HOTFIX_ORDER.includes(g.name));
    const h = graphOf(r, "hotfix").goals.filter((g) => g.name !== "code");
    expect(h).toEqual(s);
  });

  test("triage: an AI goal makes comment.md; the comment action is redone on it", () => {
    const t = graphOf(load(), "triage");
    expect(t.goals).toEqual([
      { name: "answer", kind: "ai", target: "writer", make: ["comment.md"], requires: [], redoWhen: [] },
      { name: "comment", kind: "action", target: "comment", requires: ["answer"], redoWhen: ["answer"] },
    ]);
    expect(t.limits).toEqual({ rework: 0, time: 1_800_000 });
    expect(t.starts).toEqual({ issue: { unlabelled: true } });
  });

  test("the flat graph validates and pins in issue.started", () => {
    const g = graphOf(load(), "story");
    expect(FlatGraph.parse(g)).toEqual(g);
    expect(g.limits).toEqual({ rework: 2, time: 3_600_000, wait: 259_200_000 });
    expect(g.starts).toEqual({ issue: { labels: ["flaiwheel"], assignee: "$owner" } });
    expect(g.source).toBe("built-in story");
    const entry = {
      v: 2, seq: 1, id: "issue-1:1", at: "2026-12-04T00:00:00.000Z", issue: "issue-1", author: "runtime",
      kind: "issue.started", data: { policy: "story", graph: JSON.parse(JSON.stringify(g)), number: 1, title: "Add ok file", owner: "you" },
    };
    const v = validateEntry(entry);
    expect(v.ok ? "ok" : v.error).toBe("ok");
  });
});

describe("a home policy (SPEC §4.2 step 1)", () => {
  test("with a built-in's name it replaces it whole: GOLDENS 15's migrations approval", () => {
    const r = load({ policies: { "story.yaml": HOME_STORY_MIGRATIONS } });
    expect(r.refusals).toEqual([]);
    expect(r.warnings).toEqual([]);
    expect(r.policies.map((p) => [p.name, p.source])).toEqual([
      ["story", ".flaiwheel/policies/story.yaml"],
      ["hotfix", "built-in hotfix"],
      ["triage", "built-in triage"],
    ]);
    const g = graphOf(r, "story");
    expect(g.goals.map((x) => x.name)).toEqual([...STORY_ORDER.slice(0, 10), "migration-approved", "ready", "merged"]);
    expect(g.source).toBe(".flaiwheel/policies/story.yaml");
    expect(g.goals.find((x) => x.name === "migration-approved")).toEqual({
      name: "migration-approved", kind: "approval", target: "$owner", requires: ["code"], redoWhen: ["$change"],
      description: "the owner reads the story's database migrations, if any, before the PR is marked ready", peopleLast: ["tests", "review", "description"],
    });
    expect(g.goals.find((x) => x.name === "ready")!.requires).toEqual(["ready-approved", "up-to-date", "comments", "migration-approved"]);
  });

  test("a copy that drops goals is the whole policy: nothing is inherited", () => {
    const r = load({ policies: { "triage.yaml": "policy: triage\nstarts: { issue: { unlabelled: true } }\ngoals:\n  answer: { make: reply.md, by: writer }\ndone: [answer]\n" } });
    expect(r.refusals).toEqual([]);
    expect(goalNames(r, "triage")).toEqual(["answer"]);
    expect(graphOf(r, "triage").limits).toEqual({});
  });

  test("a goal edited in a copy keeps its position", () => {
    const r = load({ policies: { "story.yaml": editedCopy("story", { goals: { review: "{ make: $findings, by: reviewer, requires: [tests], if-fails: code }" } }) } });
    expect(r.refusals).toEqual([]);
    expect(goalNames(r, "story")).toEqual(STORY_ORDER);
    expect(graphOf(r, "story").goals.find((x) => x.name === "review")).toEqual({
      name: "review", kind: "ai", target: "reviewer", make: ["$findings"], requires: ["tests"], redoWhen: ["$change"], ifFails: "code",
    });
  });

  test("two home policies with one name are a load error", () => {
    const text = editedCopy("story");
    const r = load({ policies: { "a.yaml": text, "b.yaml": text } });
    expect(codes(r)).toEqual(["duplicate-policy"]);
    expect(r.refusals[0]!.message).toBe("story: defined twice in the home (.flaiwheel/policies/a.yaml, .flaiwheel/policies/b.yaml)");
  });

  test("starts, goals and done are required; a policy is complete", () => {
    expect(codes(only({ "p.yaml": "policy: p\ngoals:\n  last: { run: tests }\ndone: [last]\n" }))).toEqual(["parse"]);
    expect(codes(only({ "p.yaml": "policy: p\nstarts: { issue: { labels: [p] } }\ndone: [last]\n" }))).toEqual(["parse"]);
    expect(codes(only({ "p.yaml": "policy: p\nstarts: { issue: { labels: [p] } }\ngoals:\n  last: { run: tests }\n" }))).toEqual(["parse"]);
  });
});

describe("the old syntax is refused with a pointer to policy copy", () => {
  const OLD = ".flaiwheel/policies/story.yaml: written in the old policy syntax; start from flaiwheel policy copy story";

  test("policy-level extends, without, if", () => {
    for (const [key, text] of [
      ["extends", "policy: story\nextends: story\nlimits: { rework: 1 }\n"],
      ["without", "policy: story\nwithout: [comments]\n"],
      ["if", "policy: story\nif: labels(x)\n"],
    ] as const) {
      const r = load({ policies: { "story.yaml": text } });
      expect(codes(r)).toEqual(["old-syntax"]);
      expect(r.refusals[0]!.message).toBe(`${OLD} (old key: ${key})`);
    }
  });

  test("each goal-level old key, and by: without make:", () => {
    for (const goal of ["if: paths(x)", "on: code", "needs: [code]", "rework: code", "check: tests", "door: open-pr", "observe: pr-merged", "approve: owner", "commits: true", "findings: true", "files: [a.md]"]) {
      const key = goal.split(":")[0]!;
      const r = load({ policies: { "story.yaml": editedCopy("story", { goals: { tests: `{ run: tests, requires: [code], ${goal} }` } }) } });
      expect(codes(r)).toEqual(["old-syntax"]);
      expect(r.refusals[0]!.message).toBe(`${OLD} (old key: tests.${key})`);
    }
    const r = load({ policies: { "story.yaml": editedCopy("story", { goals: { code: "{ by: coder, requires: [spec-approved] }" } }) } });
    expect(r.refusals[0]!.message).toBe(`${OLD} (old key: code.by)`);
  });

  test("a whole old file names its first old key; the built-in named is the one it extends", () => {
    const r = load({ policies: { "docs.yaml": "policy: docs\nextends: story\ngoals:\n  review: { by: reviewer, findings: true, on: code, needs: [tests], rework: code }\n" } });
    expect(r.refusals).toEqual([
      {
        code: "old-syntax",
        file: ".flaiwheel/policies/docs.yaml",
        policy: "docs",
        message:
          ".flaiwheel/policies/docs.yaml: written in the old policy syntax; start from flaiwheel policy copy story (old key: extends)",
      },
    ]);
    // the built-in it would have replaced stays loaded
    expect(r.policies.map((p) => p.name)).toEqual(["story", "hotfix", "triage"]);
  });

  test("no extends and no built-in's name: the pointer is story; goal keys in file order", () => {
    const r = load({ policies: { "docs.yaml": "policy: docs\ngoals:\n  a: { make: a.md, by: writer }\n  b: { by: reviewer, on: code }\n" } });
    expect(r.refusals.map((x) => x.message)).toEqual([
      ".flaiwheel/policies/docs.yaml: written in the old policy syntax; start from flaiwheel policy copy story (old key: b.by)",
    ]);
  });

  test("oldSyntaxKeys reads a raw file", () => {
    expect(oldSyntaxKeys({ policy: "p", goals: { a: { make: "$code", by: "coder" } } })).toEqual([]);
    expect(oldSyntaxKeys({ policy: "p", goals: { a: { by: "coder", commits: true } } })).toEqual(["a.by", "a.commits"]);
    expect(oldSyntaxKeys({ goals: { a: { on: "x" } }, if: "y", extends: "story" })).toEqual(["if", "extends", "a.on"]);
    expect(oldSyntaxKeys("nope")).toEqual([]);
  });
});

describe("one goal entry (SPEC §4.1)", () => {
  test("none or two verbs", () => {
    const r = only({ "p.yaml": solo("  last: { requires: [] }\n  two: { run: tests, act: open-pr }") });
    expect(codes(r)).toEqual(["verbs", "verbs"]);
    expect(r.refusals[0]!.message).toBe(".flaiwheel/policies/p.yaml: goal last has no verb; a goal has exactly one of make, run, act, wait-for, ask");
    expect(r.refusals[1]!.message).toContain("goal two has 2 verbs (run, act)");
  });

  test("unknown keys are refused", () => {
    expect(codes(only({ "p.yaml": solo("  last: { run: tests, after: [x] }") }))).toEqual(["parse"]);
    expect(codes(only({ "p.yaml": solo("  last: { run: tests }", "extra: 1\n") }))).toEqual(["parse"]);
  });

  test("make: names $code, $findings or file names; one or a list; never $code with $findings", () => {
    const ok = only({ "p.yaml": solo("  last: { make: [$code, notes.md, shot.png], by: coder }") });
    expect(ok.refusals).toEqual([]);
    expect(graphOf(ok, "p").goals[0]!.make).toEqual(["$code", "notes.md", "shot.png"]);
    expect(graphOf(only({ "p.yaml": solo("  last: { make: spec.md, by: writer }") }), "p").goals[0]!.make).toEqual(["spec.md"]);
    const r = only({ "p.yaml": solo("  a: { make: [$code, $findings], by: coder }\n  b: { make: [a/b.md], by: writer }\n  c: { make: $verdict, by: writer }\n  d: { make: [], by: writer }\n  last: { make: [x.md, x.md], by: writer, requires: [a, b, c, d] }") });
    expect(refs(r)).toEqual(["make a", "make b", "make c", "make d", "make last"]);
    expect(r.refusals[0]!.message).toBe("p: goal a (.flaiwheel/policies/p.yaml): make: names both $code and $findings; a goal makes one of them");
    expect(r.refusals[2]!.message).toBe('p: goal c (.flaiwheel/policies/p.yaml): make: names "$verdict"; it names $code, $findings or plain file names');
  });

  test("make: needs by:", () => {
    const r = only({ "p.yaml": solo("  last: { make: $code }") });
    expect(refs(r)).toEqual(["by last"]);
    expect(r.refusals[0]!.message).toBe("p: goal last (.flaiwheel/policies/p.yaml): make: needs by: <executor> (who makes it)");
  });

  test("skills and do only on an AI goal; with only on an action", () => {
    const r = only({ "p.yaml": solo("  a: { make: $code, by: coder, with: { x: 1 } }\n  last: { run: tests, requires: [a], skills: [s], do: hi }") });
    expect(refs(r)).toEqual(["with-not-action a", "ai-only-key last"]);
    expect(r.refusals[0]!.message).toBe("p: goal a (.flaiwheel/policies/p.yaml): with: is only for an action (act:), not make: (x)");
    expect(r.refusals[1]!.message).toBe("p: goal last (.flaiwheel/policies/p.yaml): skills, do are only for an AI goal (make:), not run:");
  });

  test("ask: is $owner only", () => {
    expect(codes(only({ "p.yaml": solo("  last: { ask: owner }") }))).toEqual(["parse"]);
    expect(only({ "p.yaml": solo("  last: { ask: $owner, redo-when: $change, requires: [c] }\n  c: { make: $code, by: coder }") }).refusals).toEqual([]);
  });

  test("description: any goal, text for people", () => {
    const r = only({ "p.yaml": solo("  last: { wait-for: pr-merged, description: the PR is merged }") });
    expect(r.refusals).toEqual([]);
    expect(graphOf(r, "p").goals[0]!.description).toBe("the PR is merged");
  });

  test("skills are never checked", () => {
    expect(only({ "p.yaml": solo("  last: { make: $code, by: coder, skills: [no-such-skill], do: anything }") }).refusals).toEqual([]);
  });

  test("an unknown action, wait, check, or with: key", () => {
    const r = only({
      "p.yaml": solo(
        "  c0: { make: $code, by: coder }\n  a: { act: nope }\n  b: { wait-for: nope }\n  c: { run: nope, requires: [c0] }\n  w: { make: pr.md, by: writer }\n  d: { act: open-pr, requires: [w, c0], redo-when: [w, $branch], with: { forbid: [x], nope: 1 } }\n  last: { act: mark-ready, requires: [a, b, c, d] }",
      ),
    });
    expect(refs(r)).toEqual(["unknown-action a", "unknown-wait b", "unknown-check c", "unknown-with d"]);
    expect(r.refusals[0]!.message).toBe("p: goal a (.flaiwheel/policies/p.yaml): unknown action nope (actions: open-pr, update-branch, mark-ready, comment)");
    expect(r.refusals[1]!.message).toBe("p: goal b (.flaiwheel/policies/p.yaml): unknown wait nope (waits: pr-merged, pr-comments-resolved)");
    expect(r.refusals[2]!.message).toBe("p: goal c (.flaiwheel/policies/p.yaml): unknown check nope (repo.yaml checks: tests)");
  });
});

describe("redo-when: each verb's rule (SPEC §5)", () => {
  /** A policy with a code goal `c`, a files goal `w`, an approval `ok` and the goal under test `last`. */
  const with3 = (last: string) =>
    only({
      "p.yaml": solo(
        `  w: { make: notes.md, by: writer }\n  ok: { ask: $owner, requires: [w], redo-when: w }\n  c: { make: $code, by: coder, requires: [ok, w], redo-when: [ok, w] }\n  f: { make: $findings, by: reviewer, requires: [c] }\n  t: { run: tests, requires: [c] }\n  last: ${last}`,
      ).replace("done: [last]", "done: [last, f, t, ok, c, w]"),
    });
  const accepts = (last: string) => {
    const r = with3(last);
    expect(r.refusals.map((x) => x.message)).toEqual([]);
    return graphOf(r, "p").goals.find((g) => g.name === "last")!.redoWhen;
  };
  const refuses = (last: string, message?: string) => {
    const r = with3(last);
    expect(r.refusals.length).toBeGreaterThan(0);
    if (message !== undefined) expect(r.refusals[0]!.message).toBe(`p: goal last (.flaiwheel/policies/p.yaml): ${message}`);
    return codes(r);
  };

  test("run: exactly $files, the default", () => {
    expect(accepts("{ run: tests, requires: [c] }")).toEqual(["$files"]);
    expect(accepts("{ run: tests, requires: [c], redo-when: $files }")).toEqual(["$files"]);
    expect(refuses("{ run: tests, requires: [c], redo-when: $change }", "redo-when: $change is refused; run tests takes $files (a check is run on the exact files: use $files)")).toEqual(["redo-when"]);
    expect(refuses("{ run: tests, requires: [c, w], redo-when: [$files, w] }", "redo-when: w is a goal that makes files, which is refused; run tests takes $files (a check is run on the exact files: use $files)")).toEqual(["redo-when"]);
    expect(refuses("{ run: tests, requires: [c], redo-when: [] }", "redo-when: $files is missing; run tests takes $files (a check is run on the exact files: use $files)")).toEqual(["redo-when"]);
  });

  test("act update-branch: exactly $main and $files, the default", () => {
    expect(accepts("{ act: update-branch, requires: [c] }")).toEqual(["$main", "$files"]);
    expect(accepts("{ act: update-branch, requires: [c], redo-when: [$files, $main] }")).toEqual(["$files", "$main"]);
    expect(refuses("{ act: update-branch, requires: [c], redo-when: $main }", "redo-when: $files is missing; act update-branch takes $main and $files")).toEqual(["redo-when"]);
  });

  test("act open-pr: $branch plus at most one goal that makes files; default $branch", () => {
    expect(accepts("{ act: open-pr, requires: [c] }")).toEqual(["$branch"]);
    expect(accepts("{ act: open-pr, requires: [c, w], redo-when: [w, $branch] }")).toEqual(["w", "$branch"]);
    const allowed = "act open-pr takes $branch, plus at most one goal that makes files (the PR body)";
    expect(refuses("{ act: open-pr, requires: [c, w], redo-when: w }", `redo-when: $branch is missing; ${allowed}`)).toEqual(["redo-when"]);
    expect(refuses("{ act: open-pr, requires: [c, f], redo-when: [f, $branch] }", `redo-when: f is an AI goal that makes $findings, which is refused; ${allowed}`)).toEqual(["redo-when"]);
    expect(refuses("{ act: open-pr, requires: [c], redo-when: [$change, $branch] }", `redo-when: $change is refused; ${allowed}`)).toEqual(["redo-when"]);
  });

  test("act comment: exactly one goal that makes files; no default", () => {
    expect(accepts("{ act: comment, requires: [w], redo-when: w }")).toEqual(["w"]);
    const allowed = "act comment takes exactly one goal that makes files (the text posted)";
    expect(refuses("{ act: comment, requires: [w] }", `redo-when: is needed; ${allowed}`)).toEqual(["redo-when"]);
    expect(refuses("{ act: comment, requires: [w, ok], redo-when: [w, ok] }", `redo-when: ok is an approval, which is refused; ${allowed}`)).toEqual(["redo-when"]);
  });

  test("act mark-ready: goal names only, or nothing", () => {
    expect(accepts("{ act: mark-ready, requires: [c] }")).toEqual([]);
    expect(accepts("{ act: mark-ready, requires: [c, t], redo-when: [ok, t] }")).toEqual(["ok", "t"]);
    expect(refuses("{ act: mark-ready, requires: [c], redo-when: $change }", "redo-when: $change is refused; act mark-ready takes goal names only, or nothing")).toEqual(["redo-when"]);
  });

  test("wait-for: nothing", () => {
    expect(accepts("{ wait-for: pr-merged, requires: [c] }")).toEqual([]);
    expect(refuses("{ wait-for: pr-merged, requires: [c], redo-when: c }", "redo-when: c is an AI goal that makes $code, which is refused; wait-for pr-merged takes nothing (a wait is never redone)")).toEqual(["redo-when"]);
  });

  test("ask: $change and/or goals that make files; $files refused; one is needed", () => {
    expect(accepts("{ ask: $owner, requires: [c] , redo-when: $change }")).toEqual(["$change"]);
    expect(accepts("{ ask: $owner, requires: [c], redo-when: [$change, w] }")).toEqual(["$change", "w"]);
    const allowed = "ask $owner takes $change and/or goals that make files ($files refused: an approval is of a change or a text)";
    expect(refuses("{ ask: $owner, requires: [c], redo-when: $files }", `redo-when: $files is refused; ${allowed}`)).toEqual(["redo-when"]);
    expect(refuses("{ ask: $owner, requires: [c] }", `redo-when: is needed; ${allowed}`)).toEqual(["redo-when"]);
    expect(refuses("{ ask: $owner, requires: [c], redo-when: [] }", `redo-when names nothing; ${allowed}`)).toEqual(["redo-when"]);
  });

  test("make $findings: exactly $change, the default", () => {
    expect(accepts("{ make: $findings, by: reviewer, requires: [c] }")).toEqual(["$change"]);
    expect(refuses("{ make: $findings, by: reviewer, requires: [c], redo-when: $files }", "redo-when: $files is refused; make $findings by reviewer takes $change")).toEqual(["redo-when"]);
  });

  test("make with files only: $change and/or file goals and approvals, or nothing", () => {
    expect(accepts("{ make: pr.md, by: writer }")).toEqual([]);
    expect(accepts("{ make: pr.md, by: writer, requires: [c], redo-when: $change }")).toEqual(["$change"]);
    expect(accepts("{ make: pr.md, by: writer, requires: [ok], redo-when: [ok, w] }")).toEqual(["ok", "w"]);
    expect(refuses("{ make: pr.md, by: writer, requires: [c], redo-when: [$files] }")).toEqual(["redo-when"]);
    expect(refuses("{ make: pr.md, by: writer, requires: [t], redo-when: t }", "redo-when: t is a check, which is refused; make pr.md by writer takes $change and/or goal names (goals that make files, approvals), or nothing")).toEqual(["redo-when"]);
  });

  test("make $code: goal names only (approvals, file goals)", () => {
    expect(accepts("{ make: [$code, notes2.md], by: coder, requires: [ok] , redo-when: ok }")).toEqual(["ok"]);
    for (const bad of ["$change", "$files", "$branch"]) {
      expect(refuses(`{ make: $code, by: coder, requires: [c], redo-when: ${bad} }`, `redo-when: ${bad} is refused; make $code by coder takes goal names only (approvals, goals that make files)`)).toContain("redo-when");
    }
  });

  test("unknown words and goals, with a hint for a missing $", () => {
    expect(refuses("{ run: tests, requires: [c], redo-when: $diff }", "redo-when: $diff is no flaiwheel word ($change, $files, $main, $branch); run tests takes $files (a check is run on the exact files: use $files)")).toEqual(["redo-when"]);
    expect(refuses("{ ask: $owner, requires: [c], redo-when: change }", "redo-when names unknown goal change; flaiwheel's own words take a $: $change")).toEqual(["unknown-goal"]);
  });

  test("effectiveRedoWhen fills the verb's default", () => {
    expect(effectiveRedoWhen({ kind: "check", target: "tests" })).toEqual(["$files"]);
    expect(effectiveRedoWhen({ kind: "action", target: "update-branch" })).toEqual(["$main", "$files"]);
    expect(effectiveRedoWhen({ kind: "action", target: "open-pr", redoWhen: ["d", "$branch"] })).toEqual(["d", "$branch"]);
    expect(effectiveRedoWhen({ kind: "ai", target: "r", make: ["$findings"] })).toEqual(["$change"]);
    expect(effectiveRedoWhen({ kind: "ai", target: "c", make: ["$code"] })).toEqual([]);
    expect(effectiveRedoWhen({ kind: "wait", target: "pr-merged" })).toEqual([]);
  });
});

describe("structure (SPEC §4.2 step 4)", () => {
  test("a goal named in redo-when must be required, directly or through others", () => {
    const r = only({ "p.yaml": solo("  w: { make: a.md, by: writer }\n  x: { make: b.md, by: writer, requires: [w] }\n  y: { ask: $owner, requires: [x], redo-when: w }\n  last: { act: comment, redo-when: w, requires: [y] }\n  z: { act: comment, redo-when: w }") .replace("done: [last]", "done: [last, z]") });
    expect(refs(r)).toEqual(["requires-missing z"]);
    expect(r.refusals[0]!.message).toBe("p: goal z (.flaiwheel/policies/p.yaml): redo-when names w, which it doesn't require; add w to requires");
  });

  test("a goal about the code must require a make: $code goal", () => {
    const r = only({
      "p.yaml": solo("  c: { make: $code, by: coder }\n  t: { run: tests }\n  f: { make: $findings, by: reviewer }\n  pr: { act: open-pr }\n  a: { ask: $owner, redo-when: $change }\n  last: { act: mark-ready, requires: [c, t, f, pr, a] }"),
    });
    expect(refs(r)).toEqual(["needs-code t", "needs-code f", "needs-code pr", "needs-code a"]);
    expect(r.refusals[0]!.message).toBe("p: goal t (.flaiwheel/policies/p.yaml): redo-when $files is about the code, but nothing it requires makes $code; add c (make: $code) to requires");
    expect(r.refusals[1]!.message).toBe("p: goal f (.flaiwheel/policies/p.yaml): make: $findings, redo-when $change is about the code, but nothing it requires makes $code; add c (make: $code) to requires");
  });

  test("a goal that makes $code is never told to require itself", () => {
    const r = only({ "p.yaml": solo("  code: { make: [$code, notes.md], by: coder, redo-when: $change }\n  last: { run: tests, requires: [code] }") });
    expect(refs(r)).toEqual(["redo-when code"]);
  });

  test("with no make: $code goal at all, the message says to add one", () => {
    const r = only({ "p.yaml": solo("  last: { run: tests }") });
    expect(r.refusals[0]!.message).toBe("p: goal last (.flaiwheel/policies/p.yaml): redo-when $files is about the code, but nothing it requires makes $code; add a make: $code goal and require it");
  });

  test("$main alone is not about the code", () => {
    // update-branch's rule needs $files too, so only the rule refuses
    expect(codes(only({ "p.yaml": solo("  last: { act: update-branch, redo-when: $main }") }))).toEqual(["redo-when"]);
  });

  test("if-fails: an AI goal that makes $code, or one named in the failing goal's redo-when", () => {
    const r = only({
      "p.yaml": solo(
        "  spec: { make: spec.md, by: writer }\n  ok1: { ask: $owner, requires: [spec], redo-when: spec, if-fails: spec }\n  code: { make: $code, by: coder, requires: [ok1], redo-when: ok1 }\n  t: { run: tests, requires: [code], if-fails: code }\n  bad1: { run: tests, requires: [code], if-fails: spec }\n  bad2: { run: tests, requires: [code], if-fails: ok1 }\n  last: { ask: $owner, requires: [t, bad1, bad2], redo-when: $change }",
      ),
    });
    expect(refs(r)).toEqual(["if-fails bad1", "if-fails bad2"]);
    expect(r.refusals[0]!.message).toBe(
      "p: goal bad1 (.flaiwheel/policies/p.yaml): if-fails: spec neither makes $code nor is named in bad1's redo-when ($files); name a make: $code goal, or add spec to redo-when",
    );
    expect(r.refusals[1]!.message).toBe("p: goal bad2 (.flaiwheel/policies/p.yaml): if-fails: ok1 is ask $owner; the goal that fixes a failure is an AI goal (make:)");
  });

  test("a cycle over requires", () => {
    const r = only({ "p.yaml": solo("  a: { act: mark-ready, requires: [last] }\n  last: { act: mark-ready, requires: [a] }") });
    expect(codes(r)).toEqual(["cycle"]);
    expect(r.refusals[0]!.message).toBe("p (.flaiwheel/policies/p.yaml): cycle: a -> last -> a");
  });

  test("a dangling goal: no done goal requires it", () => {
    const r = only({ "p.yaml": solo("  orphan: { wait-for: pr-merged }\n  last: { wait-for: pr-merged }") });
    expect(codes(r)).toEqual(["dangling"]);
    expect(r.refusals[0]!.message).toBe("p: goal orphan (.flaiwheel/policies/p.yaml): dangling: no done goal requires it; add it to a goal's requires or to done");
  });

  test("redo-when is no edge: a goal only named there still dangles", () => {
    // description named by pr's redo-when, but pr requires review only
    const r = load({ policies: { "story.yaml": editedCopy("story", { goals: { pr: "{ act: open-pr, requires: [review], redo-when: [description, $branch], if-fails: code }" } }) } });
    expect(refs(r)).toEqual(["requires-missing pr", "dangling description"]);
  });

  test("names that point nowhere: requires, if-fails, done", () => {
    const r = only({ "p.yaml": solo("  last: { wait-for: pr-merged, requires: [y], if-fails: z }").replace("done: [last]", "done: [last, w]") });
    expect(codes(r)).toEqual(["unknown-goal", "unknown-goal", "unknown-goal"]);
  });

  test("bad starts params; $owner as assignee", () => {
    expect(codes(only({ "p.yaml": solo("  last: { wait-for: pr-merged }").replace("labels: [p]", "nope: 1") }))).toEqual(["starts"]);
    expect(only({ "p.yaml": solo("  last: { wait-for: pr-merged }").replace("labels: [p]", "labels: [p], assignee: $owner") }).refusals).toEqual([]);
    for (const [assignee, message] of [
      ["$foo", "assignee takes $owner or a login; no other $ word"],
      ["owner", "assignee: owner is the old syntax; write $owner for the repo owner"],
    ] as const) {
      const r = only({ "p.yaml": solo("  last: { wait-for: pr-merged }").replace("labels: [p]", `labels: [p], assignee: "${assignee}"`) });
      expect(codes(r)).toEqual(["starts"]);
      expect(r.refusals[0]!.message).toContain(message);
    }
  });

  test("a file that doesn't parse; repo.yaml refused", () => {
    expect(codes(only({ "p.yaml": "policy: [" }))).toEqual(["parse"]);
    const r = load({ repo: "checks: {}\n" });
    expect(codes(r)[0]).toBe("parse");
    expect(r.repo).toBeUndefined();
  });

  test("setup: one optional string beside checks (ruling R19); a non-string is refused", () => {
    const repo = (setup: string) => REPO.replace("checks:", `${setup}checks:`);
    const r = load({ repo: repo("setup: bun install --frozen-lockfile\n") });
    expect(r.refusals).toEqual([]);
    expect(r.repo?.setup).toBe("bun install --frozen-lockfile");
    for (const bad of ["setup: [a]\n", "setup: 3\n", "setup: ''\n"]) {
      const b = load({ repo: repo(bad) });
      expect(codes(b)[0]).toBe("parse");
      expect(b.repo).toBeUndefined();
    }
  });

  test("executor errors refuse the graph", () => {
    const repo = (executors: string) => `owner: you\nchecks: { tests: sh test.sh }\nexecutors:\n${executors}`;
    const p = { "p.yaml": solo("  last: { make: $code, by: coder }") };
    expect(codes(only(p, repo("  writer: { harness: scripted }\n")))).toEqual(["no-executor"]);
    expect(only(p, repo("  writer: { harness: scripted }\n")).refusals[0]!.message).toBe(
      "p: goal last (.flaiwheel/policies/p.yaml): by: coder resolves to no executor (not defined and no default)",
    );
    expect(codes(only(p, repo("  coder: [a, nope]\n  a: { harness: scripted }\n")))).toEqual(["unknown-executor"]);
    expect(codes(only(p, repo("  coder: b\n  b: [coder]\n")))).toEqual(["executor-loop"]);
    expect(only(p, repo("  default: { harness: claude, model: sonnet }\n")).refusals).toEqual([]);
  });
});

describe("people last (SPEC §7.1)", () => {
  test("$change and $files are both the code; a goal name is its own target", () => {
    const r = only({
      "p.yaml": solo(
        "  w: { make: a.md, by: writer }\n  c: { make: $code, by: coder }\n  t: { run: tests, requires: [c] }\n  f: { make: $findings, by: reviewer, requires: [c] }\n  n: { make: b.md, by: writer, requires: [w], redo-when: w }\n  aw: { ask: $owner, requires: [n, w], redo-when: w }\n  last: { ask: $owner, requires: [t, f, aw], redo-when: $change }",
      ),
    });
    expect(r.refusals).toEqual([]);
    const g = graphOf(r, "p");
    expect(g.goals.find((x) => x.name === "last")!.peopleLast).toEqual(["t", "f"]);
    expect(g.goals.find((x) => x.name === "aw")!.peopleLast).toEqual(["n"]);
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

  test("a home copy of story starts on the same issues as the built-in did", () => {
    const r = load({ policies: { "story.yaml": HOME_STORY_MIGRATIONS } });
    expect(matchPolicy(r, issue(["flaiwheel"]), "you").winner).toBe("story");
  });

  test("match report", () => {
    const r = load();
    const text = renderMatch(matchPolicy(r, issue(["flaiwheel", "hotfix"]), "you"), issue(["flaiwheel", "hotfix"]));
    const lines = text.split("\n");
    expect(lines[0]).toBe('issue #1 "Add ok file" (labels flaiwheel, hotfix, assignee you)');
    expect(lines.filter((l) => l.startsWith("  ")).map((l) => l.trim().split(/\s+/).slice(0, 2).join(" "))).toEqual(["story ✓", "hotfix ✓", "triage ✗"]);
    expect(lines.at(-1)).toBe("-> hotfix (most specific; beats story)");
  });

  test("a tie is a load error that says what to change: a copy --as keeps its built-in's starts", () => {
    const r = load({ policies: { "story2.yaml": editedCopy("story", { policy: "story2" }) } });
    expect(codes(r)).toEqual(["precedence"]);
    expect(r.refusals[0]!.message).toBe(
      "story and story2 can start on the same issue with the same specificity (labels flaiwheel, assignee $owner vs labels flaiwheel, assignee $owner): an issue labelled flaiwheel assigned to $owner matches both; change one's starts",
    );
    const fixed = load({ policies: { "story2.yaml": editedCopy("story", { policy: "story2", starts: "{ issue: { labels: [flaiwheel, docs, extra], assignee: $owner } }" }) } });
    expect(fixed.refusals).toEqual([]);
  });

  test("different labels of one count still tie, and the refusal names an issue that matches both", () => {
    const r = load({ policies: { "quickfix.yaml": editedCopy("hotfix", { policy: "quickfix", starts: "{ issue: { labels: [flaiwheel, quickfix], assignee: $owner } }" }) } });
    expect(codes(r)).toEqual(["precedence"]);
    expect(r.refusals[0]!.message).toContain(": an issue labelled flaiwheel, hotfix, quickfix assigned to $owner matches both; change one's starts");
  });
});

describe("policy check report", () => {
  test("lists policies, refusals and warnings", () => {
    const ok = renderCheck(load());
    expect(ok.split("\n")[0]).toBe("policy check: 3 policies, 0 refusals, 0 warnings");
    expect(ok).toContain("story   12 goals · starts issue (labels flaiwheel, assignee $owner)  (built-in story)");
    expect(ok.split("\n").at(-1)).toBe("ok");
    const bad = renderCheck(load({ policies: { "story.yaml": "policy: story\nextends: story\nlimits: { rework: 1 }\n" } }));
    expect(bad).toContain("refused:\n  [old-syntax] .flaiwheel/policies/story.yaml: written in the old policy syntax; start from flaiwheel policy copy story (old key: extends)");
    expect(bad.split("\n").at(-1)).toBe("refused: fix the files above");
  });

  test("extra warnings from the IO side, with their detail lines", () => {
    const text = renderCheck(load(), [{ code: "builtin-changed", message: "x.yaml: built-in story changed since this copy", detail: ["--- a", "+++ b", "@@ -1 +1 @@", "-x", "+y"] }]);
    expect(text.split("\n")[0]).toBe("policy check: 3 policies, 0 refusals, 1 warning");
    expect(text).toContain("warnings:\n  [builtin-changed] x.yaml: built-in story changed since this copy\n    --- a\n    +++ b\n    @@ -1 +1 @@\n    -x\n    +y\n");
    expect(text.split("\n").at(-1)).toBe("ok");
  });
});
