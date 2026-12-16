/**
 * The agent commands and the owner's through the CLI only, as subprocesses (SPEC §10.4, §11): `why` (GOLDENS 2),
 * `check` with uncommitted files (GOLDENS 9), the refusals of GOLDENS 7 from a run and from the owner, `end ok`
 * refusing a missing or invalid delivered file and the finding entries it writes (SPEC §10.1, §5), `status` from a
 * run; `policy migrate` (GOLDENS 16), `policy explain|match|check`, `watch`, `--json`. No reply carries news of the
 * journal (SPEC §1: not in v1). The claude harness end to end is in claude-harness.test.ts.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ScriptStep } from "../../src/adapters/harness-scripted.ts";
import { issueContext, openRuntime } from "../../src/runtime/repo.ts";
import { renderStatus } from "../../src/runtime/status.ts";
import { git } from "../../src/util/git.ts";
import { CliWorld, CODE_RUN, entryLines, F1, HAPPY, reviewRun, SPEC_RUN } from "../helpers/cli-world.ts";
import { readBuiltin } from "../../src/config/read.ts";
import { copyText, flaiwheelVersion } from "../../src/runtime/policy-copy.ts";
import { editedCopy, HOME_STORY_MIGRATIONS } from "../helpers/load.ts";

let w: CliWorld | undefined;
afterEach(() => {
  w?.cleanup();
  w = undefined;
});

/** GOLDENS 16's home policy: a second review before `pr`. */
const SECOND_REVIEW = copyText("story", readBuiltin("story"), flaiwheelVersion())
  .replace(
    "skills: [flaiwheel-review] }\n",
    "skills: [flaiwheel-review] }\n  second-review:  { make: $findings, by: reviewer, requires: [tests], redo-when: $change, if-fails: code }\n",
  )
  .replace("{ act: $open-pr, requires: [description], redo-when", "{ act: $open-pr, requires: [description, second-review], redo-when");
const FINDINGS_SHAPE = '{ "raised": [{ "title", "blocking" }], "resolved": ["<fid>"] }';

/** Ticks and approvals of GOLDENS 1 up to `waiting ready-approved` (issue-1:29). */
function upToReadyApproved(cw: CliWorld): void {
  cw.tick();
  cw.ok(["approve", "issue-1", "spec-approved"]);
  cw.tick();
  cw.tick();
  const t = cw.tick();
  expect(entryLines(t).at(-1)).toMatch(/^issue-1:29 runtime waiting ready-approved for owner · diff /);
}

/** The lines an agent step printed after `$ <command>`, up to the next step. */
function reply(lines: string[], command: string): string[] {
  const at = lines.indexOf(`  | $ ${command}`);
  if (at < 0) throw new Error(`no step ${command} in:\n${lines.join("\n")}`);
  const out: string[] = [];
  for (const l of lines.slice(at + 1)) {
    if (!l.startsWith("  |   ")) break;
    out.push(l.slice(6));
  }
  return out;
}

describe("why (GOLDENS 2)", () => {
  test("the coder asks why pr isn't open: the tree of what it waits for and its part; nothing is written", () => {
    const code: ScriptStep[] = [{ write: { path: "ok.txt", content: "ok\n" } }, { commit: "add ok.txt" }, { cli: ["why", "pr"] }, { cli: ["check", "tests"] }, { cli: ["end", "ok"] }];
    w = new CliWorld({ agents: { ...HAPPY, code: [code] } });
    w.tick();
    w.ok(["approve", "issue-1", "spec-approved"]);
    const t = w.tick();
    expect(reply(t, "flaiwheel why pr")).toEqual([
      "pr: blocked",
      "  requires description: blocked",
      "    requires review: blocked",
      "      requires tests: blocked",
      "        requires code: producing (your run, issue-1-r2)",
      "pr is an action: flaiwheel opens it once these hold. Your part: commit, then `flaiwheel check tests`, then `flaiwheel end ok`.",
    ]);
    // nothing between run.started and the check's evidence
    expect(w.kinds().slice(10, 13)).toEqual(["run.started", "evidence", "run.ended"]);
    // the PR opens only after the review and the PR body
    const lines = [...w.tick(), ...w.tick()].filter((l) => /^issue-\d+:\d+ /.test(l)).map((l) => l.split(" ").slice(2, 4).join(" "));
    const open = lines.indexOf("action.requested open-pr");
    expect(open).toBeGreaterThan(-1);
    expect(lines.indexOf("evidence review")).toBeLessThan(open);
    expect(lines.indexOf("evidence description")).toBeLessThan(open);
    expect(lines.indexOf("evidence description")).toBeGreaterThan(lines.indexOf("evidence review"));
  }, 60_000);

  test("why for a goal that holds, for an unknown goal, and for the caller's own goal", () => {
    const code: ScriptStep[] = [{ cli: ["why", "spec"] }, { cli: ["why", "nope"] }, { cli: ["why", "code"] }, ...CODE_RUN];
    w = new CliWorld({ agents: { ...HAPPY, code: [code], review: [reviewRun({}, [{ cli: ["why", "review"] }])] } });
    w.tick();
    w.ok(["approve", "issue-1", "spec-approved"]);
    const t = w.tick();
    expect(reply(t, "flaiwheel why spec")).toEqual([expect.stringMatching(/^spec: holds · writer issue-1-r1 · text [0-9a-f]{64}$/)]);
    const nope = reply(t, "flaiwheel why nope");
    expect(nope[0]).toStartWith("no goal nope in issue-1");
    expect(nope.at(-1)).toBe("[exit 1]");
    const own = reply(t, "flaiwheel why code");
    expect(own[0]).toBe("code: producing (your run, issue-1-r2)");
    expect(own.join("\n")).not.toContain("once these hold");
    const r = reply(w.tick(), "flaiwheel why review");
    expect(r[0]).toBe("review: producing (your run, issue-1-r3)");
    expect(r.join("\n")).toContain("findings.json");
    for (const l of [...t, ...r]) expect(l).not.toContain("news");
  }, 60_000);
});

describe("GOLDENS 7: an agent cannot forge", () => {
  test("owner, world, action and finding commands from a run are refused, and the owner can't call agent commands; nothing is written", () => {
    const spec: ScriptStep[] = [
      { cli: ["approve", "issue-1", "spec-approved"] },
      { cli: ["world", "merge", "1"] },
      { cli: ["tick"] },
      { cli: ["policy", "migrate", "issue-1"] },
      { cli: ["open-pr"] },
      { cli: ["finding", "looks wrong", "--blocking"] },
      ...SPEC_RUN,
    ];
    const code: ScriptStep[] = [
      { cli: ["resolve", "F1"] },
      { write: { path: "$FLAIWHEEL_OUT/findings.json", content: '{"raised":[{"title":"forged","blocking":true}],"resolved":["F1"]}\n' } },
      ...CODE_RUN,
    ];
    w = new CliWorld({ agents: { ...HAPPY, spec: [spec], code: [code] } });
    const t1 = w.tick();
    expect(reply(t1, "flaiwheel approve issue-1 spec-approved")).toEqual(["refused: approve is an owner command", "[exit 3]"]);
    expect(reply(t1, "flaiwheel world merge 1")).toEqual(["refused: world is an owner command", "[exit 3]"]);
    expect(reply(t1, "flaiwheel tick")).toEqual(["refused: tick is an owner command", "[exit 3]"]);
    expect(reply(t1, "flaiwheel policy migrate issue-1")).toEqual(["refused: policy is an owner command", "[exit 3]"]);
    expect(reply(t1, "flaiwheel open-pr")).toEqual(["refused: open-pr is not an agent command", "[exit 3]"]);
    expect(reply(t1, 'flaiwheel finding "looks wrong" --blocking')).toEqual(["refused: finding is not an agent command", "[exit 3]"]);
    expect(w.kinds()).toEqual(["observed", "issue.started", "observed", "run.planned", "run.started", "run.ended", "evidence", "waiting"]);

    // the owner: an approval out of turn, an agent command, a dead run's env, a reject without a note, an approval twice
    const early = w.run(["approve", "issue-1", "ready-approved"]);
    expect([early.code, early.stderr.trim()]).toEqual([3, "refused: ready-approved is not waiting (blocked: requires pr)"]);
    const end = w.run(["end", "ok"]);
    expect([end.code, end.stderr.trim()]).toEqual([3, "refused: end is an agent command"]);
    const dead = w.run(["end", "ok"], { FLAIWHEEL_RUN: "issue-1-r1", FLAIWHEEL_ISSUE: "issue-1" });
    expect(dead.code).toBe(3);
    expect(dead.stderr.trim()).toBe("refused: issue-1-r1 is not a live run");
    expect(w.run(["reject", "issue-1", "spec-approved"]).code).toBe(2);
    expect(w.ok(["approve", "issue-1", "spec-approved"])[0]).toMatch(/\(issue-1:9\)$/);
    const again = w.run(["approve", "issue-1", "spec-approved"]);
    expect([again.code, again.stderr.trim()]).toEqual([3, "refused: spec-approved is not waiting (holds)"]);
    expect(w.entries()).toHaveLength(9);

    // the coder's findings.json is ignored: code delivers no file, so end ok reads nothing from $FLAIWHEEL_OUT
    const t2 = w.tick();
    expect(reply(t2, "flaiwheel resolve F1")).toEqual(["refused: resolve is not an agent command", "[exit 3]"]);
    expect(reply(t2, "flaiwheel end ok")).toEqual(["ended ok (issue-1:13)"]);
    const kinds = w.kinds();
    expect(kinds).not.toContain("finding.raised");
    expect(kinds).not.toContain("finding.resolved");
    expect(existsSync(join(w.state, "runs", "issue-1-r2", "out", "findings.json"))).toBe(true);
    // only the runtime, the world and the owner wrote anything but the agents' own run.ended
    for (const e of w.entries()) if (e.author.startsWith("agent:")) expect(e.kind).toBe("run.ended");
  }, 60_000);

  test("end ok refuses a missing or invalid findings.json, one line per problem, writes nothing, and the run goes on (SPEC §10.1)", () => {
    const out = "$FLAIWHEEL_OUT/findings.json";
    const review: ScriptStep[] = [
      { cli: ["end", "ok"] },
      { write: { path: out, content: "{ not json" } },
      { cli: ["end", "ok"] },
      { write: { path: out, content: '{"raised":[{"title":"two\\nlines","blocking":true}],"resolved":["F9"]}\n' } },
      { cli: ["end", "ok"] },
      { cli: ["status"] }, // still a live run: an agent command is answered
      { write: { path: out, content: `${JSON.stringify({ raised: [F1, { title: "a note", blocking: false }], resolved: [] })}\n` } },
      { cli: ["end", "ok", "--note", "two-raised"] },
    ];
    w = new CliWorld({ agents: { ...HAPPY, review: [review] } });
    w.tick();
    w.ok(["approve", "issue-1", "spec-approved"]);
    w.tick();
    const cw = w;
    const t = cw.named(cw.tick());
    const path = "<tmp>/state/runs/issue-1-r3/out/findings.json";
    const ends = t.flatMap((l, i) => (l === "  | $ flaiwheel end ok" ? [i] : []));
    const replyAt = (i: number) => {
      const r: string[] = [];
      for (const l of t.slice(i + 1)) {
        if (!l.startsWith("  |   ")) break;
        r.push(l.slice(6));
      }
      return r;
    };
    expect(replyAt(ends[0]!)).toEqual([`refused: end ok: ${path} is missing; expected ${FINDINGS_SHAPE}`, "[exit 3]"]);
    const bad = replyAt(ends[1]!);
    expect(bad[0]).toStartWith(`refused: end ok: ${path} `);
    expect(bad[0]).toEndWith(`; expected ${FINDINGS_SHAPE}`);
    expect(bad.at(-1)).toBe("[exit 3]");
    const two = replyAt(ends[2]!);
    expect(two).toHaveLength(3); // the two-line title and the resolved id that isn't open
    expect(two.slice(0, 2).every((l) => l.startsWith(`refused: end ok: ${path} `) && l.endsWith(`; expected ${FINDINGS_SHAPE}`))).toBe(true);
    expect(two.join("\n")).toContain("F9");
    expect(replyAt(t.indexOf("  | $ flaiwheel status")).at(-1)).not.toBe("[exit 3]");
    expect(replyAt(t.indexOf("  | $ flaiwheel end ok --note two-raised"))).toEqual(["raised F1 (blocking) at D1", "raised F2 (note) at D1", "ended ok (issue-1:20)"]);
    expect(entryLines(t).slice(1, 5)).toEqual([
      'issue-1:18 agent:issue-1-r3 finding.raised F1 blocking "ok.txt has no trailing newline check" at D1',
      'issue-1:19 agent:issue-1-r3 finding.raised F2 note "a note" at D1',
      "issue-1:20 agent:issue-1-r3 run.ended ok",
      "issue-1:21 runtime evidence review failed · diff D1, 1 open blocking finding: F1 (issue-1-r3)",
    ]);
    // the refused ends wrote nothing between run.started and the first finding
    expect(cw.kinds().slice(16, 19)).toEqual(["run.started", "finding.raised", "finding.raised"]);
  }, 60_000);

  test("end ok refuses an empty delivered file; a file the goal doesn't name is ignored", () => {
    const spec: ScriptStep[] = [
      { write: { path: "$FLAIWHEEL_OUT/spec.md", content: "" } },
      { write: { path: "$FLAIWHEEL_OUT/extra.txt", content: "not named\n" } },
      { cli: ["end", "ok"] },
      ...SPEC_RUN,
    ];
    w = new CliWorld({ agents: { spec: [spec] } });
    const t = w.named(w.tick());
    expect(reply(t, "flaiwheel end ok")[0]).toMatch(/^refused: end ok: <tmp>\/state\/runs\/issue-1-r1\/out\/spec\.md is empty; expected /);
    const ended = w.entries().find((e) => e.kind === "run.ended");
    expect(ended?.kind === "run.ended" && Object.keys(ended.data.files ?? {})).toEqual(["spec.md"]);
    expect(t.join("\n")).not.toContain("extra.txt is");
  }, 60_000);
});

describe("GOLDENS 9: story-uncommitted-files", () => {
  test("an agent's check runs the committed tree and names the uncommitted files; the policy doesn't check again", () => {
    const code: ScriptStep[] = [
      { write: { path: "ok.txt", content: "ok\n" } },
      { commit: "add ok.txt" },
      { write: { path: "scratch.txt", content: "scratch work" } },
      { write: { path: "notes.md", content: "# notes\n\nthings to remember for later!!\n" } },
      { cli: ["check", "tests"] },
      { cli: ["end", "ok"] },
    ];
    w = new CliWorld({ agents: { ...HAPPY, code: [code] } });
    w.tick();
    w.ok(["approve", "issue-1", "spec-approved"]);
    const t = w.tick();
    expect(t).toContain("  | write scratch.txt (12 bytes)");
    expect(t).toContain("  | write notes.md (40 bytes)");
    expect(reply(t, "flaiwheel check tests")).toEqual([expect.stringMatching(/^tests passed at [0-9a-f]{40} \(log: .*\); 2 uncommitted files not checked: notes\.md, scratch\.txt$/)]);
    w.tick();
    w.tick();
    w.ok(["approve", "issue-1", "ready-approved"]);
    w.tick();
    w.ok(["world", "merge", "1"]);
    w.tick();
    expect(w.kinds().at(-1)).toBe("issue.closed");
    expect(w.entries().filter((e) => e.kind === "evidence" && e.data.goal === "tests")).toHaveLength(1);
    expect(git(["diff", "--name-only", "origin/main", "origin/story/issue-1"], { cwd: w.repo }).trim()).toBe("ok.txt");
    const checkouts = join(w.state, "checkouts");
    expect(existsSync(checkouts) ? readdirSync(checkouts) : []).toEqual([]);
  }, 90_000);
});

describe("GOLDENS 16: story-policy-pinned", () => {
  test("a home policy added mid-flight changes nothing until migrate; then only the new goal is made", () => {
    w = new CliWorld({ agents: { ...HAPPY, "second-review": [reviewRun()] } });
    upToReadyApproved(w);
    mkdirSync(join(w.repo, ".flaiwheel", "policies"), { recursive: true });
    writeFileSync(join(w.repo, ".flaiwheel", "policies", "story.yaml"), SECOND_REVIEW);
    expect(w.tick()).toEqual(["nothing to do"]);

    const status = w.ok(["status", "issue-1"]);
    expect(status.slice(0, 2)).toEqual(['story issue-1  "Add ok file"', "  pinned graph differs from the current files (+ second-review, pr changed) -> flaiwheel policy migrate issue-1"]);
    // an agent can't migrate (GOLDENS 7 covers the run env); the owner can
    expect(w.ok(["policy", "migrate", "issue-1"])).toEqual(["migrated issue-1: + second-review, pr changed; evidence kept (issue-1:30)"]);
    expect(w.ok(["status", "issue-1"])[1]).not.toContain("pinned graph differs");
    expect(w.ok(["policy", "migrate", "issue-1"])[0]).toBe("issue-1 already runs under the current story graph; nothing written");

    const cw = w;
    const t = cw.named(entryLines(cw.tick()));
    expect(t).toEqual([
      "issue-1:31 runtime run.planned issue-1-r5 second-review: due, never produced",
      expect.stringMatching(/^issue-1:32 runtime run\.started issue-1-r5 second-review by reviewer \(scripted, copy at T\d+\)$/),
      "issue-1:33 agent:issue-1-r5 run.ended ok",
      expect.stringMatching(/^issue-1:34 runtime evidence second-review ok · diff D\d+, 0 open findings \(issue-1-r5\)$/),
    ]);
    expect(cw.tick()).toEqual(["nothing to do"]);

    const entries = cw.entries();
    expect(entries.filter((e) => e.kind === "run.planned" && e.data.goal === "code")).toHaveLength(1);
    expect(entries.filter((e) => e.kind === "run.planned" && e.data.goal === "description")).toHaveLength(1);
    expect(entries.filter((e) => e.kind === "evidence" && e.data.goal === "tests")).toHaveLength(1);
    expect(entries.filter((e) => e.kind === "action.requested" && e.data.action === "open-pr")).toHaveLength(1);
    expect(entries.filter((e) => e.kind === "waiting" && e.data.goal === "ready-approved")).toHaveLength(1);
    expect(cw.forge().list()).toHaveLength(1);
    const after = cw.ok(["status", "issue-1"]);
    expect(after.find((l) => l.trim().startsWith("ready-approved"))).toMatch(/⏸ waiting for you · diff [0-9a-f]+ -> flaiwheel approve issue-1 ready-approved$/);
    // the second review's brief: no skill hint, an Outputs line for findings.json
    const b = readFileSync(join(cw.state, "runs", "issue-1-r5", "brief.md"), "utf8");
    expect(b).not.toContain("Use the ");
    expect(b).toContain("\n- findings.json: ");
  }, 90_000);
});

describe("status from a run", () => {
  test("an ended run's env is refused; a live run gets the graph without owner commands, as one JSON value with --json", () => {
    const code: ScriptStep[] = [{ cli: ["status", "--json"] }, { cli: ["status"] }, { cli: ["check", "nope"] }, ...CODE_RUN];
    w = new CliWorld({ agents: { ...HAPPY, code: [code] } });
    w.tick();
    const ended = { FLAIWHEEL_RUN: "issue-1-r1", FLAIWHEEL_ISSUE: "issue-1" };
    const r = w.run(["status", "--json"], ended);
    expect(r.code).toBe(3);
    expect(JSON.parse(r.stdout).err[0]).toBe("refused: issue-1-r1 is not a live run");
    expect(w.run(["status"], ended).code).toBe(3);
    // another issue's run name with this issue's env
    expect(w.run(["status", "--json"], { FLAIWHEEL_RUN: "issue-2-r1", FLAIWHEEL_ISSUE: "issue-1" }).code).toBe(3);

    w.ok(["approve", "issue-1", "spec-approved"]);
    const t = w.tick();
    const json = reply(t, "flaiwheel status --json");
    expect(json).toHaveLength(1);
    const value = JSON.parse(json[0]!);
    expect(value.issue).toBe("issue-1");
    expect(value.goals.find((g: { goal: string }) => g.goal === "code").state).toBe("producing");
    expect(value.news).toBeUndefined();
    const plain = reply(t, "flaiwheel status");
    expect(plain.join("\n")).not.toContain("->");
    expect(plain.join("\n")).not.toContain("news");
    expect(reply(t, "flaiwheel check nope")).toEqual(["no check named nope in repo.yaml", "[exit 1]"]);
  }, 60_000);

  test("a run's status carries no owner commands and no pin-differs line; the owner's status does", () => {
    w = new CliWorld({ agents: HAPPY });
    w.tick(); // waiting spec-approved for the owner
    mkdirSync(join(w.repo, ".flaiwheel", "policies"), { recursive: true });
    writeFileSync(join(w.repo, ".flaiwheel", "policies", "story.yaml"), SECOND_REVIEW);
    const rt = openRuntime(w.env(), w.repo);
    const owner = renderStatus(rt, "issue-1");
    expect(owner).toContain("-> flaiwheel approve issue-1 spec-approved");
    expect(owner).toContain("-> flaiwheel policy migrate issue-1");
    const agent = renderStatus(rt, "issue-1", { forAgent: true });
    expect(agent).not.toContain("->");
    expect(agent).not.toContain("pinned graph differs");
    expect(agent).toContain("⏸ waiting for you");
    w.ok(["approve", "issue-1", "spec-approved"]);
    w.tick();
    const brief = readFileSync(join(w.state, "runs", "issue-1-r2", "brief.md"), "utf8");
    expect(brief).not.toContain("-> flaiwheel");
    expect(brief).not.toContain("pinned graph differs");
    expect(issueContext(rt, "issue-1").issue).toBe("issue-1");
  }, 60_000);
});

describe("policy commands", () => {
  test("explain, match and check through the CLI", () => {
    w = new CliWorld({ policies: { "story.yaml": HOME_STORY_MIGRATIONS } });
    const ex = w.ok(["policy", "explain", "story"]);
    expect(ex[0]).toBe("story (13 goals) from .flaiwheel/policies/story.yaml, a copy of built-in story");
    expect(ex.find((l) => l.includes("migration-approved  ask"))).toMatch(/^11 {2}migration-approved {2}ask \$owner +code +\$change +people last: after tests, review, description$/);
    expect(ex).toContain(`${" ".repeat(24)}the owner reads the story's database migrations, if any, before the PR is marked ready`);
    expect(ex.find((l) => /^12\s+ready\s/.test(l))).toContain("ready-approved, up-to-date, comments, migration-approved");
    expect(ex.some((l) => l.startsWith("done: merged · limits: rework 2, time 60m, wait 3d"))).toBe(true);
    expect(w.run(["policy", "explain", "nope"]).code).toBe(1);

    expect(w.ok(["policy", "match", "1"]).at(-1)).toBe("-> story");
    expect(w.ok(["policy", "match", "issue-1"]).at(-1)).toBe("-> story");

    const check = w.ok(["policy", "check"]);
    expect(check[0]).toMatch(/^policy check: \d+ policies, 0 refusals, \d+ warnings?$/);
    expect(check.at(-1)).toBe("ok");

    writeFileSync(join(w.repo, ".flaiwheel", "policies", "story.yaml"), editedCopy("story", { goals: { tests: "{ run: lint, requires: [code] }" } }));
    const bad = w.run(["policy", "check"]);
    expect(bad.code).toBe(1);
    expect(bad.stdout.trimEnd().split("\n").at(-1)).toBe("refused: fix the files above");
  }, 60_000);
});

describe("watch", () => {
  test("ticks in a loop and prints only new journal lines", () => {
    w = new CliWorld({ agents: HAPPY });
    const out = w.ok(["watch", "--interval", "10", "--max-ticks", "3"]);
    const lines = entryLines(out);
    expect(lines[0]).toBe("issue-1:1 world observed issue #1 (labels flaiwheel, policy:story, assignee you)");
    expect(lines.at(-1)).toMatch(/^issue-1:8 runtime waiting spec-approved for owner · spec /);
    expect(out).not.toContain("nothing to do");
    expect(w.run(["watch", "--interval", "x"]).code).toBe(2);
  }, 60_000);

  test("a note the tick repeats is printed once; --json is a usage error", () => {
    w = new CliWorld({ agents: HAPPY, policies: { "story.yaml": editedCopy("story", { goals: { tests: "{ run: lint, requires: [code], if-fails: code }" } }) } });
    const out = w.ok(["watch", "--interval", "10", "--max-ticks", "3"]);
    expect(out.filter((l) => l.startsWith("policies refused, no issue started:"))).toHaveLength(1);
    const r = w.run(["watch", "--max-ticks", "1", "--json"]);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("watch has no --json form");
  }, 60_000);
});

describe("--json", () => {
  test("journal, status and a refusal each give one JSON value", () => {
    w = new CliWorld({ agents: HAPPY });
    w.tick();
    const j = JSON.parse(w.ok(["journal", "issue-1", "--json"]).join("\n"));
    expect(j.map((e: { kind: string }) => e.kind).slice(0, 2)).toEqual(["observed", "issue.started"]);
    const s = JSON.parse(w.ok(["status", "issue-1", "--json"]).join("\n"));
    expect(s.goals.find((g: { goal: string }) => g.goal === "spec-approved").state).toBe("producing");
    const r = w.run(["approve", "issue-1", "ready-approved", "--json"]);
    expect(r.code).toBe(3);
    expect(JSON.parse(r.stdout).err[0]).toBe("refused: ready-approved is not waiting (blocked: requires pr)");
  }, 60_000);
});

describe("a rework brief names what sent it back", () => {
  test("a rejection: the goal from the approval, and the owner's note under Rework", () => {
    w = new CliWorld({ agents: { ...HAPPY, spec: [SPEC_RUN, SPEC_RUN] } });
    w.tick();
    w.ok(["reject", "issue-1", "spec-approved", "--note", "name the layout"]);
    w.tick();
    const b = readFileSync(join(w.state, "runs", "issue-1-r2", "brief.md"), "utf8");
    expect(b).toContain('You run goal `spec` of issue-1, "Add ok file", sent back by `spec-approved`.');
    const at = b.indexOf("\n## Rework\n");
    expect(b.slice(at, b.indexOf("\n## ", at + 1))).toContain("name the layout");
    expect(readFileSync(join(w.state, "runs", "issue-1-r2", "inputs", "rework.md"), "utf8")).toContain("name the layout");
  }, 60_000);

  test("a PR comment is quoted as data, under Rework and whole in rework.md (GOLDENS 13)", () => {
    w = new CliWorld({ agents: { ...HAPPY, code: [CODE_RUN, CODE_RUN] } });
    upToReadyApproved(w);
    w.ok(["world", "comment", "1", 'please also check for a "trailing" newline']);
    w.tick();
    const b = readFileSync(join(w.state, "runs", "issue-1-r5", "brief.md"), "utf8");
    expect(b).toContain('\n## Rework\n- comment c1 (data): "please also check for a \\"trailing\\" newline"\n');
    expect(readFileSync(join(w.state, "runs", "issue-1-r5", "inputs", "rework.md"), "utf8")).toContain('> please also check for a "trailing" newline\n');
  }, 90_000);
});
