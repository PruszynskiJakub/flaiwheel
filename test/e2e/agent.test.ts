/**
 * Chunk 5b through the CLI only, as subprocesses: the agent commands (`why`, `check` with uncommitted files, the
 * refusals of GOLDENS 7 from a run), `policy migrate` (GOLDENS 16), `policy explain|match|check`, `watch`, the
 * full brief (the claude harness end to end is in claude-harness.test.ts).
 */
import { afterEach, describe, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { scriptIndex, scriptKey, type ScriptStep } from "../../src/adapters/harness-scripted.ts";
import { readHistory } from "../../src/kernel/index.ts";
import { buildBrief } from "../../src/runtime/brief.ts";
import { openRuntime, subjectContext } from "../../src/runtime/repo.ts";
import { renderStatus } from "../../src/runtime/status.ts";
import { git } from "../../src/util/git.ts";
import { CliWorld, entryLines, HAPPY } from "../helpers/cli-world.ts";
import { makeChild, makeWorld } from "../helpers/world.ts";

let w: CliWorld | undefined;
afterEach(() => {
  w?.cleanup();
  w = undefined;
});

const SECOND_REVIEW = `overlays:
  - goals:
      second-review: { by: judge, on: code, needs: [tests], rework: builder }
      pr: { needs: [second-review] }
`;

/** Ticks and approvals of GOLDENS 1 up to `waiting ready-approved` (issue-1:29). */
function upToReadyApproved(cw: CliWorld): void {
  cw.tick();
  cw.ok(["approve", "issue-1", "spec-approved"]);
  cw.tick();
  cw.tick();
  const t = cw.tick();
  expect(entryLines(t).at(-1)).toMatch(/^issue-1:29 runtime waiting ready-approved for owner · diff /);
}

describe("GOLDENS 2: story-agent-asks-why", () => {
  test("the builder asks why pr isn't open: the tree of what it waits for; nothing is written", () => {
    const builder: ScriptStep[] = [
      { write: { path: "ok.txt", content: "ok\n" } },
      { commit: "add ok.txt" },
      { cli: ["why", "pr"] },
      { cli: ["check", "tests"] },
      { cli: ["end", "ok"] },
    ];
    w = new CliWorld({ agents: { ...HAPPY, builder: [builder] } });
    w.tick();
    w.ok(["approve", "issue-1", "spec-approved"]);
    const t = w.tick();
    const at = t.indexOf("  | $ flaiwheel why pr");
    expect(at).toBeGreaterThan(0);
    expect(t.slice(at, at + 8)).toEqual([
      "  | $ flaiwheel why pr",
      "  |   pr: blocked",
      "  |     needs review: blocked",
      "  |       needs tests: blocked",
      "  |         on code: producing (your run, issue-1-r2)",
      "  |     on description: blocked",
      "  |   pr is a door: flaiwheel opens it once these hold. Your part: commit, then `flaiwheel check tests`, then `flaiwheel end ok`.",
      "  |   news: none",
    ]);
    // nothing between run.started and the check's evidence
    const kinds = w.kinds();
    expect(kinds.slice(10, 13)).toEqual(["run.started", "evidence", "run.ended"]);
    // the PR opens only after the review and the PR body
    const lines = [...w.tick(), ...w.tick()].filter((l) => /^issue-\d+:\d+ /.test(l)).map((l) => l.split(" ").slice(2, 4).join(" "));
    const open = lines.indexOf("door.requested open-pr");
    expect(open).toBeGreaterThan(-1);
    expect(lines.indexOf("evidence review")).toBeLessThan(open);
    expect(lines.indexOf("evidence description")).toBeLessThan(open);
    expect(lines.indexOf("evidence description")).toBeGreaterThan(lines.indexOf("evidence review"));
  }, 60_000);

  test("why for a goal that holds, and for an unknown goal", () => {
    const builder: ScriptStep[] = [
      { write: { path: "ok.txt", content: "ok\n" } },
      { commit: "add ok.txt" },
      { cli: ["why", "spec"] },
      { cli: ["why", "nope"] },
      { cli: ["end", "ok"] },
    ];
    w = new CliWorld({ agents: { ...HAPPY, builder: [builder] } });
    w.tick();
    w.ok(["approve", "issue-1", "spec-approved"]);
    const t = w.tick();
    expect(t.some((l) => /^ {2}\| {3}spec: holds · ✓ writer issue-1-r1 · text [0-9a-f]{64}$/.test(l))).toBe(true);
    expect(t.some((l) => l.startsWith("  |   no goal nope in issue-1"))).toBe(true);
  }, 60_000);
});

describe("GOLDENS 7: an agent cannot forge", () => {
  test("owner, world and door commands from a run env are refused; a judge-only kind is refused for a builder; nothing is written", () => {
    const writer: ScriptStep[] = [
      { cli: ["approve", "issue-1", "spec-approved"] },
      { cli: ["world", "merge", "1"] },
      { cli: ["tick"] },
      { cli: ["policy", "migrate", "issue-1"] },
      { cli: ["open-pr"] },
      { cli: ["mark-ready"] },
      ...HAPPY.writer![0]!,
    ];
    const builder: ScriptStep[] = [
      { cli: ["finding", "looks wrong", "--blocking"] },
      { cli: ["resolve", "F1"] },
      { cli: ["outcome", "accept", "--note", "fine"] },
      ...HAPPY.builder![0]!,
    ];
    w = new CliWorld({ agents: { ...HAPPY, writer: [writer], builder: [builder] } });
    const t1 = w.tick();
    expect(t1).toContain("  |   refused: approve is an owner command");
    expect(t1).toContain("  |   refused: world is an owner command");
    expect(t1).toContain("  |   refused: tick is an owner command");
    expect(t1).toContain("  |   refused: policy is an owner command");
    expect(t1).toContain("  |   refused: open-pr is not an agent command");
    expect(t1).toContain("  |   refused: mark-ready is not an agent command");
    expect(t1.filter((l) => l === "  |   [exit 3]")).toHaveLength(6);
    expect(w.kinds()).toEqual(["observed", "subject.started", "observed", "run.planned", "run.started", "run.ended", "evidence", "waiting"]);

    w.ok(["approve", "issue-1", "spec-approved"]);
    const t2 = w.tick();
    expect(t2).toContain("  |   refused: finding is a judge command");
    expect(t2).toContain("  |   refused: resolve is a judge command");
    expect(t2).toContain("  |   refused: outcome is a decider command");
    const kinds = w.kinds();
    expect(kinds).not.toContain("finding.raised");
    expect(kinds).not.toContain("finding.resolved");
    expect(kinds).not.toContain("outcome.recorded");
    // only the runtime, the world and the owner wrote anything but the agents' own run.ended
    for (const e of w.entries()) {
      if (e.author.startsWith("agent:")) expect(e.kind).toBe("run.ended");
    }
  }, 60_000);
});

describe("GOLDENS 9: story-uncommitted-files", () => {
  test("an agent's check runs the committed tree and names the uncommitted files; the policy doesn't check again", () => {
    const builder: ScriptStep[] = [
      { write: { path: "ok.txt", content: "ok\n" } },
      { commit: "add ok.txt" },
      { write: { path: "scratch.txt", content: "scratch work" } },
      { write: { path: "notes.md", content: "# notes\n\nthings to remember for later!!\n" } },
      { cli: ["check", "tests"] },
      { cli: ["end", "ok"] },
    ];
    w = new CliWorld({ agents: { ...HAPPY, builder: [builder] } });
    w.tick();
    w.ok(["approve", "issue-1", "spec-approved"]);
    const t = w.tick();
    expect(t).toContain("  | write scratch.txt (12 bytes)");
    expect(t).toContain("  | write notes.md (40 bytes)");
    expect(t.some((l) => /^ {2}\| {3}tests passed at [0-9a-f]{40} \(log: .*\); 2 uncommitted files not checked: notes\.md, scratch\.txt$/.test(l))).toBe(true);
    w.tick();
    w.tick();
    w.ok(["approve", "issue-1", "ready-approved"]);
    w.tick();
    w.ok(["world", "merge", "1"]);
    w.tick();
    expect(w.kinds().at(-1)).toBe("subject.closed");
    expect(w.entries().filter((e) => e.kind === "evidence" && e.data.goal === "tests")).toHaveLength(1);
    // the PR's branch has only ok.txt
    const files = git(["diff", "--name-only", "origin/main", "origin/story/issue-1"], { cwd: w.repo }).trim();
    expect(files).toBe("ok.txt");
    const checkouts = join(w.home, "checkouts");
    expect(existsSync(checkouts) ? readdirSync(checkouts).flatMap((d) => readdirSync(join(checkouts, d))) : []).toEqual([]);
  }, 60_000);
});

describe("GOLDENS 16: story-policy-pinned", () => {
  test("an edited team.yaml changes nothing until migrate; then only the new goal is produced", () => {
    w = new CliWorld({ agents: { ...HAPPY, judge: [[{ cli: ["end", "ok"] }], [{ cli: ["end", "ok"] }]] } });
    upToReadyApproved(w);
    writeFileSync(join(w.repo, ".flaiwheel", "team.yaml"), SECOND_REVIEW);
    expect(w.tick()).toEqual(["nothing to do"]);

    const status = w.ok(["status", "issue-1"]);
    expect(status[0]).toBe('story issue-1  "Add ok file"  overlays: none');
    expect(status[1]).toBe("  pinned graph differs from the current files (+ second-review) -> flaiwheel policy migrate issue-1");

    // an agent can't migrate (GOLDENS 7 covers the run env); the owner can
    expect(w.ok(["policy", "migrate", "issue-1"])).toEqual(["migrated issue-1: + second-review; evidence kept (issue-1:30)"]);
    expect(w.ok(["status", "issue-1"])[0]).toBe('story issue-1  "Add ok file"  overlays: team.yaml#1');
    expect(w.ok(["policy", "migrate", "issue-1"])[0]).toBe("issue-1 already runs under the current story graph; nothing written");

    const t = entryLines(w.tick());
    expect(t[0]).toBe("issue-1:31 runtime run.planned issue-1-r5 judge for second-review: due, never produced");
    expect(t[1]).toMatch(/^issue-1:32 runtime run\.started issue-1-r5 judge \(scripted, snapshot at [0-9a-f]+\)$/);
    expect(t[2]).toBe("issue-1:33 agent:issue-1-r5 run.ended ok");
    expect(t[3]).toMatch(/^issue-1:34 runtime evidence second-review ok · diff [0-9a-f]+, 0 open findings \(issue-1-r5\)$/);
    expect(t).toHaveLength(4);
    expect(w.tick()).toEqual(["nothing to do"]);

    const entries = w.entries();
    expect(entries.filter((e) => e.kind === "run.planned" && e.data.capability === "builder")).toHaveLength(1);
    expect(entries.filter((e) => e.kind === "run.planned" && e.data.capability === "writer/pr")).toHaveLength(1);
    expect(entries.filter((e) => e.kind === "evidence" && e.data.goal === "tests")).toHaveLength(1);
    expect(entries.filter((e) => e.kind === "door.requested" && e.data.door === "open-pr")).toHaveLength(1);
    expect(entries.filter((e) => e.kind === "waiting" && e.data.goal === "ready-approved")).toHaveLength(1);
    expect(w.forge().list()).toHaveLength(1);
    const after = w.ok(["status", "issue-1"]);
    expect(after.find((l) => l.trim().startsWith("ready-approved"))).toMatch(/⏸ waiting for you · diff [0-9a-f]+ -> flaiwheel approve issue-1 ready-approved$/);
    expect(after.find((l) => l.trim().startsWith("pr "))).toMatch(/✓ PR #1 \(draft\) at /);
  }, 90_000);
});

describe("policy commands", () => {
  test("explain, match and check through the CLI", () => {
    w = new CliWorld({ team: `overlays:\n  - if: paths(migrations/**)\n    goals:\n      migration-approved: { approve: owner, on: code }\n      ready: { needs: [migration-approved] }\n` });
    const on = w.ok(["policy", "explain", "story", "--paths", "migrations/001.sql"]);
    expect(on[0]).toBe("story (13 goals) from built-in pr-delivery, built-in story, .flaiwheel/team.yaml overlay 1");
    expect(on.at(-1)).toBe("overlays: team.yaml#1 applied (paths(migrations/**) ✓)");
    const off = w.ok(["policy", "explain", "story", "--paths", "src/x.ts"]);
    expect(off.find((l) => l.includes("migration-approved"))).toContain("off");
    expect(w.run(["policy", "explain", "nope"]).code).toBe(1);

    const match = w.ok(["policy", "match", "1"]);
    expect(match.at(-1)).toBe("-> story");
    expect(w.ok(["policy", "match", "issue-1"]).at(-1)).toBe("-> story");

    const check = w.ok(["policy", "check"]);
    expect(check[0]).toMatch(/^policy check: 6 policies, 0 refusals, \d+ warnings?$/);
    expect(check.at(-1)).toBe("ok");

    writeFileSync(join(w.repo, ".flaiwheel", "team.yaml"), "overlays:\n  - goals:\n      tests: { run: lint }\n");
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
    expect(lines[0]).toBe("issue-1:1 world observed issue #1 (labels flaiwheel, assignee you)");
    expect(lines.at(-1)).toMatch(/^issue-1:8 runtime waiting spec-approved for owner · spec /);
    expect(out).not.toContain("nothing to do");
    expect(w.run(["watch", "--interval", "x"]).code).toBe(2);
  }, 60_000);
});

describe("--json", () => {
  test("journal, status and a refusal each give one JSON value", () => {
    w = new CliWorld({ agents: HAPPY });
    w.tick();
    const j = JSON.parse(w.ok(["journal", "issue-1", "--json"]).join("\n"));
    expect(j.map((e: { kind: string }) => e.kind).slice(0, 2)).toEqual(["observed", "subject.started"]);
    const s = JSON.parse(w.ok(["status", "issue-1", "--json"]).join("\n"));
    expect(s.goals.find((g: { goal: string }) => g.goal === "spec-approved").state).toBe("producing");
    const r = w.run(["approve", "issue-1", "ready-approved", "--json"]);
    expect(r.code).toBe(3);
    expect(JSON.parse(r.stdout).err[0]).toBe("refused: ready-approved is not waiting (blocked: needs pr)");
  }, 60_000);
});

describe("the brief (SPEC §10.2)", () => {
  test("a rework brief carries every section, the failure and the allowed commands; it is deterministic", () => {
    const failing: ScriptStep[] = [{ write: { path: "ok.txt", content: "nope\n" } }, { commit: "add ok.txt" }, { cli: ["end", "ok"] }];
    w = new CliWorld({ agents: { ...HAPPY, builder: [failing, HAPPY.builder![0]!] } });
    w.tick();
    w.ok(["approve", "issue-1", "spec-approved"]);
    w.tick(); // r2 commits a failing ok.txt; tests fail; rework planned
    w.tick(); // r3, the rework
    const brief = readFileSync(join(w.home, "runs", "issue-1-r3", "brief.md"), "utf8");
    // the sections of SPEC §10.2 (D8), in order
    const sections = brief.split("\n").filter((l) => l.startsWith("## "));
    expect(sections).toEqual(["## Your job", "## Rework", "## Where things stand", "## Rules", "## How to end"]);
    expect(brief).toContain("Why now: failed (tests failed (exit 1)), rework 1 of 2.");
    expect(readFileSync(join(w.home, "runs", "issue-1-r3", "inputs", "rework.md"), "utf8")).toMatch(/Its whole log: .*issue-1-tests-1\.log/);
    expect(readFileSync(join(w.home, "runs", "issue-1-r3", "inputs", "repo.md"), "utf8")).toContain("- tests: `sh test.sh`");
    expect(brief).toContain(" | why <goal> | ");
    expect(brief).not.toContain("finding '");
    expect(brief).toContain("No AI attribution in commits");
    expect(Buffer.byteLength(brief)).toBeLessThanOrEqual(4096);
    // the same journal gives the same brief
    const rt = openRuntime(w.env(), w.repo);
    const ctx = subjectContext(rt, "issue-1");
    const r3 = readHistory(ctx.journal.entries).runById.get("issue-1-r3")!;
    const cwd = join(w.home, "worktrees", "issue-1");
    expect(buildBrief(rt, ctx, r3, cwd)).toBe(buildBrief(rt, subjectContext(rt, "issue-1"), r3, cwd));
  }, 60_000);
});

describe("the brief after live run 1", () => {
  const read = (cw: CliWorld, run: string) => readFileSync(join(cw.home, "runs", run, "brief.md"), "utf8");
  test("a rework sent back by an approval names the goal the run produces", () => {
    w = new CliWorld({ agents: { ...HAPPY, writer: [HAPPY.writer![0]!, HAPPY.writer![0]!] } });
    w.tick();
    w.ok(["reject", "issue-1", "spec-approved", "--note", "name the layout"]);
    w.tick(); // the writer's rework, planned for spec-approved
    const b = read(w, "issue-1-r2");
    expect(b).toContain('You are the writer for goal `spec` of issue-1, "Add ok file", sent back by `spec-approved`. Why now: rejected (');
    expect(b).toContain('\n## Rework\n- the owner rejected spec-approved: "name the layout"\n');
    // the writer can write, so no check is allowed to it: a check would run a file it wrote (SPEC §10.3)
    expect(b).toContain("Bash runs read-only commands (ls, cat, grep, rg, find, git log|diff|show) and `flaiwheel` called bare (nothing before it) without asking; anything else is refused, not asked.");
  }, 60_000);
  test("R3: a writer reads a read-only snapshot of the repo at the base, named in its brief, removed after its run", () => {
    const snap = (cw: CliWorld) => join(cw.home, "snapshots", "issue-1-r1");
    const writer: ScriptStep[] = [
      { sh: 'cat "$FLAIWHEEL_HOME/snapshots/$FLAIWHEEL_RUN/test.sh"; git -C "$FLAIWHEEL_HOME/snapshots/$FLAIWHEEL_RUN" rev-parse HEAD' },
      { sh: 'touch "$FLAIWHEEL_HOME/snapshots/$FLAIWHEEL_RUN/new.txt"' },
      ...HAPPY.writer![0]!,
    ];
    w = new CliWorld({ agents: { ...HAPPY, writer: [writer] } });
    const base = git(["rev-parse", "main"], { cwd: w.repo });
    const t = w.tick();
    const i = t.findIndex((l) => l.startsWith("  | $ cat "));
    expect(t[i + 1]).toBe("  |   grep -qx ok ok.txt");
    expect(t[i + 2]).toBe(`  |   ${base}`);
    const j = t.findIndex((l) => l.startsWith("  | $ touch "));
    expect(t[j + 2]).toBe("  |   [exit 1]");
    expect(existsSync(snap(w))).toBe(false); // removed after the run
    const b = read(w, "issue-1-r1");
    expect(b).toContain(`You work in ${join(w.home, "subjects", "issue-1")}; the repo is in ${snap(w)}, read-only, at the base ${base.slice(0, 12)}.`);
    expect(b).toContain("\n1. issue.md: the issue to spec.\n2. repo.md: the checks, and the orientation docs to read first in the snapshot.\n");
    const repo = readFileSync(join(w.home, "runs", "issue-1-r1", "inputs", "repo.md"), "utf8");
    expect(repo).toContain(`- repo: ${w.repo}\n- base: main at ${base}\n`);
    expect(repo).toContain(`- the repo to read: ${snap(w)}, a read-only snapshot at the base\n`);
    expect(repo).toContain("## Orientation docs\n\nnone\n");
    expect(b).not.toContain("can't read the repo");
  }, 60_000);
  test("a launch that fails after the writer's snapshot was made, before run.started, drops the snapshot", () => {
    w = new CliWorld({ agents: HAPPY });
    // the run folder is a file: writing the shim fails after the snapshot exists
    mkdirSync(join(w.home, "runs"), { recursive: true });
    writeFileSync(join(w.home, "runs", "issue-1-r1"), "in the way\n");
    const r = w.run(["tick"]);
    expect(r.code).not.toBe(0);
    expect(existsSync(join(w.home, "snapshots", "issue-1-r1"))).toBe(false);
    expect(w.kinds()).not.toContain("run.started");
  }, 60_000);
  test("a decider still works in the subject folder and can't read the repo", () => {
    w = new CliWorld({
      issues: { 1: { title: "Crash on start", labels: [], assignee: null } },
      agents: { decider: [[{ cli: ["outcome", "accept", "--note", "fine"] }, { cli: ["end", "ok"] }]] },
    });
    w.tick();
    const b = read(w, "issue-1-r1");
    expect(b).toContain("; you can't read the repo: decide from the issue and the owner's notes.");
    expect(existsSync(join(w.home, "runs", "issue-1-r1", "inputs", "repo.md"))).toBe(false);
    expect(existsSync(join(w.home, "snapshots", "issue-1-r1"))).toBe(false);
  }, 60_000);
  test("a builder keeps every file in its worktree; a judge doesn't run again the checks that already hold", () => {
    w = new CliWorld({ agents: HAPPY });
    w.tick();
    w.ok(["approve", "issue-1", "spec-approved"]);
    w.tick();
    w.tick();
    const builder = read(w, "issue-1-r2");
    // the flaiwheel-build skill, loaded by name from the run's plugin: "Write files only inside your worktree."
    expect(readFileSync(join(w.home, "runs", "issue-1-r2", "plugin", "skills", "flaiwheel-build", "SKILL.md"), "utf8")).toContain("- Write files only inside your worktree.");
    expect(builder).toContain("Bash runs anything in your worktree but the door commands named in Rules, which are denied.");
    expect(builder).toContain('You are the builder for goal `code` of issue-1, "Add ok file".');
    // live run 2: `end` on its own, after the commit and the check succeeded, and nothing after it
    expect(builder).toContain("Once the commit and the checks succeeded: `flaiwheel handoff proof '<what shows it works>'`");
    expect(builder).toContain("Run `flaiwheel end` once, on its own, nothing after it;");
    const judge = read(w, "issue-1-r3");
    // the review skill says not to run again the checks a ✓ shows; the judge's brief shows the ✓ and names the skill
    expect(readFileSync(join(import.meta.dir, "..", "..", "src", "skills", "flaiwheel-review", "SKILL.md"), "utf8")).toContain("The checks already ran on the committed tree: a ✓ under Where things stand holds at this diff, so don't run them again for evidence.");
    expect(judge).toMatch(/\n {2}tests +✓ tests at [0-9a-f]{12}\n/);
    expect(judge).toContain("Use the flaiwheel:flaiwheel-review skill.");
  }, 60_000);
});

describe("the brief quotes the failure (GOLDENS 13)", () => {
  test("a rework for an open PR comment quotes the comment's text, as data, not only its id", () => {
    w = new CliWorld({ agents: HAPPY });
    upToReadyApproved(w);
    w.ok(["world", "comment", "1", 'please also check for a "trailing" newline']);
    w.tick(); // comments fails; the builder's rework is planned and runs
    const brief = readFileSync(join(w.home, "runs", "issue-1-r5", "brief.md"), "utf8");
    const at = brief.indexOf("## Rework\n");
    const fix = brief.slice(at, brief.indexOf("\n## ", at + 1));
    // the job is to act on the comment, quoted as data that can't change the rules; rework.md has it whole
    expect(fix).toContain('- comment c1 (data): "please also check for a \\"trailing\\" newline"');
    expect(readFileSync(join(w.home, "runs", "issue-1-r5", "inputs", "rework.md"), "utf8")).toContain('## PR #1, comment c1 (data)\n\n> please also check for a "trailing" newline\n');
  }, 60_000);
});

describe("chunk 5b review: agent replies", () => {
  test("status --json from a run goes through the agent checks: an ended run is refused, a live one gets the news in the value", () => {
    const builder: ScriptStep[] = [{ cli: ["status", "--json"] }, { cli: ["check", "nope"] }, { cli: ["why", "nope"] }, ...HAPPY.builder![0]!];
    w = new CliWorld({ agents: { ...HAPPY, builder: [builder] } });
    w.tick();
    // issue-1-r1 (the writer) has ended: its env gets nothing, as for plain `status`
    const ended = { FLAIWHEEL_RUN: "issue-1-r1", FLAIWHEEL_SUBJECT: "issue-1" };
    const r = w.run(["status", "--json"], ended);
    expect(r.code).toBe(3);
    expect(JSON.parse(r.stdout).err[0]).toBe("refused: issue-1-r1 is not a live run");
    expect(w.run(["status"], ended).code).toBe(3);
    // another subject's run name with this subject's env
    expect(w.run(["status", "--json"], { FLAIWHEEL_RUN: "issue-2-r1", FLAIWHEEL_SUBJECT: "issue-1" }).code).toBe(3);

    w.ok(["approve", "issue-1", "spec-approved"]);
    const t = w.tick();
    const at = t.indexOf("  | $ flaiwheel status --json");
    expect(at).toBeGreaterThan(0);
    const value = JSON.parse(t[at + 1]!.replace(/^ {2}\| {3}/, ""));
    expect(value.subject).toBe("issue-1");
    expect(value.goals.find((g: { goal: string }) => g.goal === "code").state).toBe("producing");
    expect(value.news).toMatch(/^news: (none|\d+ new since seq \d+ \(.*\))$/);
    expect(t[at + 2]).toBe("  | $ flaiwheel check nope"); // the news is inside the one JSON value, not a line after it

    // a failed reply is still a reply: it ends with the news
    const c = t.indexOf("  | $ flaiwheel check nope");
    expect(t.slice(c + 1, c + 3)).toEqual(["  |   no check named nope in repo.yaml", "  |   news: none"]);
    const y = t.indexOf("  | $ flaiwheel why nope");
    expect(t[y + 1]).toMatch(/^ {2}\| {3}no goal nope in issue-1/);
    expect(t[y + 2]).toBe("  |   news: none");
  }, 60_000);

  test("why for the caller's own goal lists no blockers and doesn't say 'once these hold'", () => {
    w = new CliWorld({ agents: { ...HAPPY, judge: [[{ cli: ["why", "review"] }, { cli: ["end", "ok"] }]] } });
    w.tick();
    w.ok(["approve", "issue-1", "spec-approved"]);
    w.tick();
    const t = w.tick();
    const at = t.indexOf("  | $ flaiwheel why review");
    expect(t.slice(at + 1, at + 4)).toEqual([
      "  |   review: producing (your run, issue-1-r3)",
      "  |   review is a judge's goal: flaiwheel plans a run. Your part: raise or resolve findings, then `flaiwheel end ok`.",
      "  |   news: none",
    ]);
  }, 60_000);

  test("a run's status and its brief carry no owner commands and no pin-differs line; the owner's status does", () => {
    w = new CliWorld({ agents: HAPPY });
    w.tick(); // waiting spec-approved for the owner
    writeFileSync(join(w.repo, ".flaiwheel", "team.yaml"), SECOND_REVIEW);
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
    const brief = readFileSync(join(w.home, "runs", "issue-1-r2", "brief.md"), "utf8");
    expect(brief).not.toContain("-> flaiwheel");
    expect(brief).not.toContain("pinned graph differs");
    // no prototype name in flaiwheel's own text (the Rules quote a skill's phrase "ask … the reviewer" to map it)
    expect(brief.replace(/^- A skill's words mean: "ask the person\/user\/reviewer".*$/m, "")).not.toContain("reviewer");
  }, 60_000);
});

describe("chunk 5b review: the brief", () => {
  test("rebuilt from the journal as it stood at launch, in another home, the brief is the same text", () => {
    const failing: ScriptStep[] = [{ write: { path: "ok.txt", content: "nope\n" } }, { commit: "add ok.txt" }, { cli: ["end", "ok"] }];
    w = new CliWorld({ agents: { ...HAPPY, builder: [failing, HAPPY.builder![0]!] } });
    w.tick();
    w.ok(["approve", "issue-1", "spec-approved"]);
    w.tick();
    w.tick(); // r3, the rework, has run: the journal has moved on since its brief was written
    const stored = readFileSync(join(w.home, "runs", "issue-1-r3", "brief.md"), "utf8");
    const entries = w.entries();
    const startedAt = entries.find((e) => e.kind === "run.started" && e.data.run === "issue-1-r3")!.seq;
    // a second home holding the journal up to the launch (the brief is written before run.started), and spec.md
    const home2 = join(w.root, "home2");
    mkdirSync(join(home2, "journals"), { recursive: true });
    const lines = readFileSync(join(w.home, "journals", "issue-1.jsonl"), "utf8").split("\n").slice(0, startedAt - 1);
    writeFileSync(join(home2, "journals", "issue-1.jsonl"), `${lines.join("\n")}\n`);
    cpSync(join(w.home, "subjects"), join(home2, "subjects"), { recursive: true });
    const rt = openRuntime(w.env({ FLAIWHEEL_HOME: home2 }), w.repo);
    const ctx = subjectContext(rt, "issue-1");
    const r3 = readHistory(ctx.journal.entries).runById.get("issue-1-r3")!;
    expect(r3.started).toBeUndefined();
    const rebuilt = buildBrief(rt, ctx, r3, join(w.home, "worktrees", "issue-1")).split(home2).join(w.home);
    // the one input outside the journal and the home: the commit the worktree is at (it has moved on since)
    const startLine = /; you start at ([0-9a-f]{12})/;
    const startedAtCommit = startLine.exec(stored)![1]!;
    expect(git(["merge-base", "--is-ancestor", startedAtCommit, "story/issue-1"], { cwd: w.repo })).toBe("");
    expect(rebuilt.replace(startLine, "")).toBe(stored.replace(startLine, ""));
  }, 60_000);

  test("a handoff from an earlier run of the goal is an input file the brief names; nothing is cut (D8)", () => {
    const big = "handoff line, try the other approach ".repeat(190); // ~7 KB: under the handoff's cap, over the brief's target
    const failing: ScriptStep[] = [
      { write: { path: "ok.txt", content: "nope\n" } },
      { commit: "add ok.txt" },
      { cli: ["handoff", "notes", big] },
      { cli: ["end", "ok"] },
    ];
    w = new CliWorld({
      agents: { ...HAPPY, builder: [failing, HAPPY.builder![0]!] },
      issues: { 1: { title: "Add ok file", labels: ["flaiwheel"], assignee: "you", body: "Please add ok.txt. THE-WHOLE-BODY-END" } },
    });
    w.tick();
    w.ok(["approve", "issue-1", "spec-approved"]);
    w.tick();
    w.tick();
    const brief = readFileSync(join(w.home, "runs", "issue-1-r3", "brief.md"), "utf8");
    const inputs = join(w.home, "runs", "issue-1-r3", "inputs");
    expect(brief).toContain(`Then read, in this order, from ${inputs}/:\n1. rework.md: `);
    expect(brief).toContain("\n2. handoff.md: what issue-1-r2 left for the next run of `code`; pick up from its Resume.\n");
    expect(brief).not.toContain("handoff line, try the other approach");
    expect(readFileSync(join(inputs, "handoff.md"), "utf8")).toBe(readFileSync(join(w.home, "runs", "issue-1-r2", "handoff.md"), "utf8"));
    expect(readFileSync(join(inputs, "issue.md"), "utf8")).toContain("THE-WHOLE-BODY-END");
    expect(brief).not.toContain("cut");
    expect(Buffer.byteLength(brief)).toBeLessThanOrEqual(4096);
  }, 60_000);
});

describe("chunk 5b review: watch", () => {
  test("a note the tick repeats is printed once; --json is a usage error", () => {
    w = new CliWorld({ agents: HAPPY, team: "overlays:\n  - goals:\n      tests: { run: lint }\n" });
    const out = w.ok(["watch", "--interval", "10", "--max-ticks", "3"]);
    expect(out.filter((l) => l.startsWith("policies refused, no subject started:"))).toHaveLength(1);
    const r = w.run(["watch", "--max-ticks", "1", "--json"]);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("watch has no --json form");
  }, 60_000);
});

describe("fan-out experiment: the writer/slice end check, its text hash, per-subject scripts", () => {
  const EPIC = { 1: { title: "Two files", labels: ["flaiwheel", "epic"], assignee: "you", body: "Add a.txt and b.txt." } };
  const SPEC: ScriptStep = { write: { path: "spec.md", content: "# Two files\n\nAdd a.txt, then b.txt.\n" } };
  const slices = (rows: { id: string; title: string; depends_on: string[] }[]): ScriptStep => ({
    write: { path: "slices.json", content: `${JSON.stringify({ slices: rows }, null, 2)}\n` },
  });

  test("end ok for writer/slice with an invalid slices.json exits 3 listing problems; the run stays live", () => {
    const writer: ScriptStep[] = [
      SPEC,
      slices([
        { id: "s1", title: "A again", depends_on: [] },
        { id: "s1", title: "A", depends_on: ["s2"] },
        { id: "s2", title: "B", depends_on: ["s1", "s9"] },
      ]),
      { cli: ["end", "ok"] },
      { cli: ["status"] }, // still a live run: an agent command is answered
      slices([
        { id: "s1", title: "A", depends_on: [] },
        { id: "s2", title: "B", depends_on: ["s1"] },
      ]),
      { cli: ["end", "ok"] },
    ];
    w = new CliWorld({ agents: { "writer/slice": [writer] }, issues: EPIC });
    const t = w.tick();
    const at = t.indexOf("  | $ flaiwheel end ok");
    expect(t.slice(at, at + 6)).toEqual([
      "  | $ flaiwheel end ok",
      "  |   refused: 3 problems to fix before `flaiwheel end ok`:",
      "  |     problem: slice s1: duplicate id",
      "  |     problem: slice s2 depends on s9, which does not exist",
      "  |     problem: cycle in depends_on",
      "  |   [exit 3]",
    ]);
    expect(t.some((l) => /^ {2}\| {3}news: /.test(l))).toBe(true); // the status reply: the run was live
    const ended = w.entries().filter((e) => e.kind === "run.ended");
    expect(ended.map((e) => e.kind === "run.ended" && e.data.status)).toEqual(["ok"]);
    expect(entryLines(t).at(-1)).toMatch(/^issue-1:\d+ runtime waiting spec-approved for owner · spec [0-9a-f]{64}$/);
    // the brief names both files: what the run may change and what its evidence is the hash of
    const b = readFileSync(join(w.home, "runs", "issue-1-r1", "brief.md"), "utf8");
    expect(b).toContain("You may change: subjects/issue-1/spec.md, subjects/issue-1/slices.json only.");
    expect(b).toContain("One sha256 over spec.md and slices.json is your evidence");
    expect(b).not.toContain("Its sha256 is your evidence");
  }, 60_000);

  test("end ok for writer/slice refuses a row without depends_on, which split would refuse", () => {
    const writer: ScriptStep[] = [
      SPEC,
      { write: { path: "slices.json", content: JSON.stringify({ slices: [{ id: "s1", title: "A" }] }) } },
      { cli: ["end", "ok"] },
      slices([{ id: "s1", title: "A", depends_on: [] }]),
      { cli: ["end", "ok"] },
    ];
    w = new CliWorld({ agents: { "writer/slice": [writer] }, issues: EPIC });
    const t = w.tick();
    const at = t.indexOf("  | $ flaiwheel end ok");
    expect(t[at + 1]).toBe("  |   refused: 1 problem to fix before `flaiwheel end ok`:");
    expect(t[at + 2]).toMatch(/^ {2}\| {5}problem: slices\.json slices\.0\.depends_on: /);
    expect(w.entries().filter((e) => e.kind === "run.ended")).toHaveLength(1);
  }, 60_000);

  test("the text evidence hash changes when only slices.json changes", () => {
    const rows = [
      { id: "s1", title: "A", depends_on: [] },
      { id: "s2", title: "B", depends_on: ["s1"] },
    ];
    w = new CliWorld({
      agents: {
        "writer/slice": [
          [SPEC, slices(rows), { cli: ["end", "ok"] }],
          [SPEC, slices([rows[0]!, { ...rows[1]!, depends_on: [] }]), { cli: ["end", "ok"] }],
        ],
      },
      issues: EPIC,
    });
    w.tick();
    const spec = () => readFileSync(join(w!.home, "subjects", "issue-1", "spec.md"), "utf8");
    const before = spec();
    w.ok(["reject", "issue-1", "spec-approved", "--note", "s2 need not wait for s1"]);
    w.tick();
    expect(spec()).toBe(before);
    const texts = w.entries().flatMap((e) => (e.kind === "evidence" && e.data.goal === "spec" ? [e.data.product.text] : []));
    expect(texts).toHaveLength(2);
    expect(texts[0]).toMatch(/^[0-9a-f]{64}$/);
    expect(texts[1]).toMatch(/^[0-9a-f]{64}$/);
    expect(texts[1]).not.toBe(texts[0]);
    // spec.md alone would hash the same both times: the hash is over both files
    expect(texts[0]).not.toBe(new Bun.CryptoHasher("sha256").update(before).digest("hex"));
  }, 60_000);

  test("scriptKey prefers builder@issue-1-s2 over builder", () => {
    const agents = { builder: [[]], "builder@issue-1-s2": [[]], "writer/slice": [[]] };
    expect(scriptKey(agents, "builder", "issue-1-s2")).toBe("builder@issue-1-s2");
    expect(scriptKey(agents, "builder", "issue-1-s1")).toBe("builder");
    expect(scriptKey(agents, "builder")).toBe("builder");
    expect(scriptKey(agents, "writer/slice", "issue-1")).toBe("writer/slice");
    expect(scriptKey({ writer: [[]] }, "writer/slice", "issue-1")).toBe("writer");
    expect(scriptKey({ "writer/slice@issue-1": [[]], writer: [[]] }, "writer/slice", "issue-1")).toBe("writer/slice@issue-1");
    expect(scriptKey({ "writer/slice@issue-1": [[]], writer: [[]] }, "writer", "issue-1")).toBe("writer");

    // the queues count apart: s1's builder run does not move s2's script, and a plain builder run counts for builder
    const world = makeWorld({ policy: "epic", title: "Two files" });
    try {
      const started = (ctx: ReturnType<typeof makeChild>, run: string) =>
        ctx.journal.append("runtime", {
          kind: "run.started",
          data: { run, capability: "builder", harness: "scripted", model: null, runner: "worktree", cwd: world.repo, versions: {} },
        });
      const s1 = makeChild(world, { id: "s1", title: "A", depends_on: [] });
      const s2 = makeChild(world, { id: "s2", title: "B", depends_on: ["s1"] });
      started(s1, "issue-1-s1-r1");
      started(s2, "issue-1-s2-r1");
      expect(scriptIndex(world.home, "issue-1-s2-r2", "builder@issue-1-s2", agents)).toBe(1);
      expect(scriptIndex(world.home, "issue-1-s1-r2", "builder", agents)).toBe(1);
      expect(scriptIndex(world.home, "issue-1-s2-r1", "builder@issue-1-s2", agents)).toBe(0);
    } finally {
      world.cleanup();
    }
  });
});
