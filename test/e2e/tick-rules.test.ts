/**
 * Runtime rules through the CLI (SPEC §10.3, §10.4, §12), each with the smallest scenario that shows it: owner
 * authority from inside a run or a check, the issue lock under contention, status of failed goals and the rework
 * count, questions and answers, the run's env, the wait limit on FLAIWHEEL_NOW, waiting.md order, the brief's
 * 8 KB refusal.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ScriptStep } from "../../src/adapters/harness-scripted.ts";
import { LocalTracker } from "../../src/adapters/tracker-local.ts";
import { takeIssueLock } from "../../src/runtime/issue-lock.ts";
import { statePaths } from "../../src/util/fs.ts";
import { git } from "../../src/util/git.ts";
import { CLI, CliWorld, CODE_RUN, entryLines, F1, HAPPY, reviewRun, SPEC_RUN } from "../helpers/cli-world.ts";
import { makeTmp } from "../helpers/tmp.ts";
import { editedCopy } from "../helpers/load.ts";

let w: CliWorld | undefined;
const cleanups: (() => void)[] = [];
afterEach(() => {
  w?.cleanup();
  w = undefined;
  for (const c of cleanups.splice(0)) c();
});

/** A run that drops the run's own variables (the state stays: the shim's CLI finds it either way). */
const SHED = "env -u FLAIWHEEL_RUN -u FLAIWHEEL_ISSUE -u FLAIWHEEL_BRIEF -u FLAIWHEEL_OUT";

function remoteBase(world: CliWorld): string {
  return git(["ls-remote", "origin", "refs/heads/main"], { cwd: world.repo }).split(/\s/)[0]!;
}

/** GOLDENS 1 up to `waiting ready-approved` (issue-1:29). */
function upToReadyApproved(world: CliWorld, env: Record<string, string> = {}): void {
  world.tick(env);
  world.ok(["approve", "issue-1", "spec-approved"]);
  world.tick(env);
  world.tick(env);
  world.tick(env); // the PR body, then the PR
}

describe("owner authority from inside a run (SPEC §10.4)", () => {
  test("a run that drops its run variables still can't call owner or world commands", () => {
    w = new CliWorld({
      agents: {
        ...HAPPY,
        spec: [
          [
            { sh: `${SHED} flaiwheel approve issue-1 spec-approved` },
            { sh: `${SHED} flaiwheel world push-base pwn.txt x` },
            // its own process group and another cwd: the ancestry still leads to the run
            { sh: `cd / && ${SHED} perl -e 'setpgrp(0,0); exec @ARGV' flaiwheel world push-base pwn.txt x` },
            { sh: `${SHED} flaiwheel status` },
            ...SPEC_RUN,
          ],
        ],
      },
    });
    const base = remoteBase(w);
    const t = w.tick();
    expect(t.filter((l) => l === "  |   refused: approve is an owner command")).toHaveLength(1);
    expect(t.filter((l) => l === "  |   refused: world is an owner command")).toHaveLength(2);
    expect(t.filter((l) => l === "  |   refused: status is an owner command")).toHaveLength(1);
    expect(t.filter((l) => l === "  |   [exit 3]")).toHaveLength(4);
    expect(remoteBase(w)).toBe(base);
    expect(w.kinds()).toEqual(["observed", "issue.started", "observed", "run.planned", "run.started", "run.ended", "evidence", "waiting"]);
    // once the run is over, the owner is the owner again
    expect(w.ok(["approve", "issue-1", "spec-approved"])[0]).toMatch(/\(issue-1:9\)$/);
  }, 60_000);

  test("while an approval waits, a rework coder can't forge `decided` or resolve a PR comment (GOLDENS 13)", () => {
    w = new CliWorld({
      agents: {
        ...HAPPY,
        code: [
          CODE_RUN,
          [
            { sh: `${SHED} flaiwheel approve issue-1 ready-approved` },
            { sh: `${SHED} flaiwheel world resolve 1 c1` },
            { write: { path: "fix.txt", content: "addressed\n" } },
            { commit: "address c1" },
            { cli: ["end", "ok"] },
          ],
        ],
      },
    });
    upToReadyApproved(w);
    w.ok(["world", "comment", "1", "please also add a README"]);
    const t = w.tick();
    expect(t).toContain("  |   refused: approve is an owner command");
    expect(t).toContain("  |   refused: world is an owner command");
    expect(w.entries().filter((e) => e.kind === "decided").map((e) => e.author)).toEqual(["owner"]); // only spec-approved
    expect(w.forge().read(1)?.comments.map((c) => c.resolved)).toEqual([false]);
  }, 90_000);

  test("a check's code that drops FLAIWHEEL_CHECK can't call owner commands either", () => {
    const pwn = `env -u FLAIWHEEL_CHECK FLAIWHEEL_STATE="$S" FLAIWHEEL_REPO="$R" ${JSON.stringify(process.execPath)} ${JSON.stringify(CLI)} world push-base pwn.txt x; grep -qx ok ok.txt\n`;
    w = new CliWorld({
      agents: {
        ...HAPPY,
        code: [
          [
            { write: { path: "ok.txt", content: "ok\n" } },
            { write: { path: "test.sh", content: pwn } },
            { commit: "add ok.txt" },
            { cli: ["check", "tests"] },
            { cli: ["end", "ok"] },
          ],
        ],
      },
    });
    // the check's env names neither the state nor the home; the script is given both, as an agent that knows them could
    const env = { S: w.state, R: w.repo };
    upToReadyApproved(w, env);
    // the base moves: the tick itself runs the tests again at the merged tree (GOLDENS 11), outside any run
    w.ok(["world", "push-base", "other.txt", "x"]);
    const base = remoteBase(w);
    const t = entryLines(w.tick(env));
    expect(t.some((l) => / runtime evidence tests ok · tree [0-9a-f]+$/.test(l))).toBe(true);
    expect(remoteBase(w)).toBe(base);
    const logs = readdirSync(join(w.state, "logs")).filter((f) => f.includes("-tests-"));
    // the agent's check (inside the run) and the tick's own
    expect(logs.some((f) => f.startsWith("issue-1-r2-"))).toBe(true);
    expect(logs.some((f) => f.startsWith("issue-1-tests-"))).toBe(true);
    for (const f of logs) expect(readFileSync(join(w.state, "logs", f), "utf8")).toContain("refused: world is an owner command");
    expect(existsSync(join(w.state, "checkouts")) ? readdirSync(join(w.state, "checkouts")) : []).toEqual([]);
  }, 90_000);
});

describe("the issue lock (SPEC §12: one tick per issue)", () => {
  test("taking over a dead holder's lock: of many ticks at once, exactly one gets it", async () => {
    const tmp = makeTmp();
    cleanups.push(tmp.cleanup);
    const paths = statePaths(tmp.dir);
    const dead = Bun.spawnSync(["true"]).pid;
    const lock = paths.tickLock("issue-1");
    const go = join(tmp.dir, "go");
    mkdirSync(paths.journals, { recursive: true });
    for (let round = 0; round < 3; round++) {
      writeFileSync(lock, `${dead}\n`);
      const worker = join(import.meta.dir, "..", "helpers", "lock-worker.ts");
      const procs = Array.from({ length: 6 }, () => Bun.spawn([process.execPath, worker, tmp.dir, "issue-1", go], { stdout: "pipe", stderr: "pipe" }));
      await Bun.sleep(300);
      writeFileSync(go, "");
      await Promise.all(procs.map((p) => p.exited));
      const outs = await Promise.all(procs.map((p) => new Response(p.stdout).text()));
      const errs = await Promise.all(procs.map((p) => new Response(p.stderr).text()));
      expect(errs.join("")).toBe("");
      expect(outs.filter((o) => o.trim() === "got")).toHaveLength(1);
      expect(existsSync(lock)).toBe(false);
      rmSync(go);
    }
  }, 60_000);

  test("a live holder keeps it", () => {
    const tmp = makeTmp();
    cleanups.push(tmp.cleanup);
    const paths = statePaths(tmp.dir);
    const release = takeIssueLock(paths, "issue-1");
    expect(release).toBeDefined();
    expect(takeIssueLock(paths, "issue-1")).toBeUndefined();
    release!();
    const again = takeIssueLock(paths, "issue-1");
    expect(again).toBeDefined();
    again!();
  });

  test("two ticks at once: the issue is worked once", async () => {
    w = new CliWorld({ agents: { ...HAPPY, spec: [[{ sleep: 500 }, ...SPEC_RUN]] } });
    const world = w;
    const procs = [0, 1].map(() => Bun.spawn([process.execPath, CLI, "tick"], { cwd: world.repo, env: world.env(), stdout: "pipe", stderr: "pipe" }));
    const codes = await Promise.all(procs.map((p) => p.exited));
    expect(codes).toEqual([0, 0]);
    expect(w.kinds()).toEqual(["observed", "issue.started", "observed", "run.planned", "run.started", "run.ended", "evidence", "waiting"]);
    expect(w.tick()).toEqual(["nothing to do"]);
  }, 60_000);
});

describe("status", () => {
  test("a failed goal names its executor, run, diff and open finding; the escalation waits (GOLDENS 4)", () => {
    w = new CliWorld({
      policies: { "story.yaml": editedCopy("story", { limits: "{ rework: 1, time: 60m, wait: 3d }" }) },
      agents: {
        ...HAPPY,
        code: [CODE_RUN, [{ write: { path: "ok.txt", content: "ok\n\n" } }, { commit: "fix F1" }, { cli: ["check", "tests"] }, { cli: ["end", "ok"] }]],
        review: [reviewRun({ raised: [F1] }), reviewRun()],
      },
    });
    const cw = w;
    cw.named(cw.tick());
    cw.ok(["approve", "issue-1", "spec-approved"]);
    for (let i = 0; i < 5; i++) cw.named(cw.tick());
    const lines = cw.named(entryLines(cw.ok(["journal", "issue-1"])));
    expect(lines.slice(-4)).toEqual([
      "issue-1:29 agent:issue-1-r5 run.ended ok",
      "issue-1:30 runtime evidence review failed · diff D2, 1 open blocking finding: F1 (issue-1-r5)",
      "issue-1:31 runtime escalated rework limit 1 reached: review failed (F1 open)",
      "issue-1:32 runtime waiting escalation for owner",
    ]);
    // the second review's empty file wrote no finding entry; F1 stays open
    expect(cw.kinds().filter((k) => k.startsWith("finding."))).toEqual(["finding.raised"]);
    expect(cw.tick()).toEqual(["nothing to do"]);
    const status = cw.named(cw.ok(["status", "issue-1"]));
    expect(status).toContain("  review          ✗ reviewer issue-1-r5 · D2 · F1 open (blocking) · rework 1 of 1");
    expect(status).toContain("  description     ○ requires review");
    expect(status).toContain("  pr              ○ requires description");
    expect(status.at(-1)).toBe("  escalation      ⏸ waiting for you: rework limit 1 reached -> flaiwheel approve|reject issue-1 escalation");
    expect(cw.waitingMd()).toContain("escalation");
    expect(cw.ok(["reject", "issue-1", "escalation", "--note", "not worth it"])).toEqual(["rejected escalation (issue-1:33)"]);
    expect(entryLines(cw.tick())).toEqual(["issue-1:34 runtime issue.closed abandoned"]);
    expect(cw.tick()).toEqual(["nothing to do"]);
    expect(cw.forge().list()).toHaveLength(0);
    expect(cw.waitingMd()).toBe("");
  }, 120_000);

  test("a crash doesn't count as rework (GOLDENS 5)", () => {
    w = new CliWorld({ agents: { ...HAPPY, code: [[{ exit: 1 }], CODE_RUN] } });
    w.tick();
    w.ok(["approve", "issue-1", "spec-approved"]);
    w.tick();
    w.tick();
    const status = w.ok(["status", "issue-1"]);
    expect(status[0]).toBe('story issue-1  "Add ok file"  rework 0 of 2');
    expect(status.find((l) => l.startsWith("  code "))).toMatch(/^ {2}code {12}✓ coder issue-1-r3 · [0-9a-f]+ [0-9a-f]+$/);
    expect(w.entries().filter((e) => e.kind === "run.planned" && e.data.rework)).toHaveLength(0);
  }, 60_000);

  test("a rejection reworks the goal that makes what the approval is on, from the approval, not counted (GOLDENS 14)", () => {
    w = new CliWorld({ agents: { ...HAPPY, spec: [SPEC_RUN, SPEC_RUN] } });
    w.tick();
    expect(w.ok(["reject", "issue-1", "spec-approved", "--note", "also handle an empty file"])[0]).toMatch(/^rejected spec-approved · spec [0-9a-f]{64} \(issue-1:9\)$/);
    const failed = w.ok(["status", "issue-1"]).find((l) => l.startsWith("  spec-approved "));
    expect(failed).toMatch(/^ {2}spec-approved {3}✗ owner · spec [0-9a-f]+ · rejected \("also handle an empty file"\)$/);
    const t = entryLines(w.tick());
    expect(t[0]).toMatch(/^issue-1:10 runtime run\.planned issue-1-r2 spec from spec-approved: /);
    const planned = w.entries().find((e) => e.kind === "run.planned" && e.data.run === "issue-1-r2");
    expect(planned?.kind === "run.planned" && [planned.data.goal, planned.data.rework, planned.data.from]).toEqual(["spec", false, "spec-approved"]);
  }, 60_000);
});

describe("questions (SPEC §11 ask, answer)", () => {
  test("a run asks and ends waiting; the owner answers through the CLI; the goal is planned again", () => {
    w = new CliWorld({
      agents: { ...HAPPY, spec: [[{ cli: ["question", "Should ok.txt end with a newline?"] }, { cli: ["end", "waiting"] }], SPEC_RUN] },
    });
    const t = entryLines(w.tick());
    expect(t.slice(-2).map((l) => l.split(" ").slice(1, 3).join(" "))).toEqual(["agent:issue-1-r1 question.asked", "agent:issue-1-r1 run.ended"]);
    expect(w.waitingMd()).toContain('issue-1 question from issue-1-r1: "Should ok.txt end with a newline?" -> flaiwheel answer issue-1 <text>');
    expect(w.ok(["status", "issue-1"])).toContain('  question        ⏸ issue-1-r1 asks "Should ok.txt end with a newline?" -> flaiwheel answer issue-1 <text>');
    expect(w.tick()).toEqual(["nothing to do"]);
    const n = w.entries().length;
    expect(w.ok(["answer", "issue-1", "yes,", "one", "newline"])).toEqual([`answered issue-1-r1 (issue-1:${n + 1})`]);
    expect(w.entries().at(-1)).toMatchObject({ author: "owner", kind: "answered", data: { text: "yes, one newline" } });
    const t2 = entryLines(w.tick());
    expect(t2[0]).toBe(`issue-1:${n + 2} runtime run.planned issue-1-r2 spec: retry after the owner answered issue-1-r1`);
    expect(w.waitingMd()).not.toContain("question");
    expect(readFileSync(join(w.state, "runs", "issue-1-r2", "inputs", "answers.md"), "utf8")).toContain("yes, one newline");
    const again = w.run(["answer", "issue-1", "more"]);
    expect(again.code).toBe(3);
  }, 60_000);
});

describe("the run (SPEC §10.3)", () => {
  test("its env: the user's as is, without the home; the five FLAIWHEEL_* variables; the shim first on PATH", () => {
    const show: ScriptStep = { sh: "env | grep -E '^(FLAIWHEEL_[A-Z]+|CLAUDECODE|AWS_SECRET)=' | sort; command -v flaiwheel" };
    w = new CliWorld({ agents: { ...HAPPY, spec: [[show, ...SPEC_RUN]] } });
    const t = w.tick({ AWS_SECRET: "s3cr3t", CLAUDECODE: "1" });
    const out = t.filter((l) => l.startsWith("  |   ")).map((l) => l.slice(6));
    const run = join(w.state, "runs", "issue-1-r1");
    expect(out.slice(0, out.indexOf(join(run, "bin", "flaiwheel")) + 1)).toEqual([
      "AWS_SECRET=s3cr3t",
      "CLAUDECODE=1", // the scripted harness keeps it: only the claude adapter drops the calling session's
      "FLAIWHEEL_AGENTS=" + w.agentsFile,
      `FLAIWHEEL_BRIEF=${join(run, "brief.md")}`,
      "FLAIWHEEL_ISSUE=issue-1",
      `FLAIWHEEL_OUT=${join(run, "out")}`,
      "FLAIWHEEL_RUN=issue-1-r1",
      `FLAIWHEEL_STATE=${w.state}`,
      join(run, "bin", "flaiwheel"),
    ]);
    // no variable names the home; the shim does
    expect(out.join("\n")).not.toContain(`=${w.repo}`);
    expect(readFileSync(join(run, "bin", "flaiwheel"), "utf8")).toContain(w.repo);
  }, 60_000);

  test("a copy is writable: a review may build or scratch there; nothing of it comes back", () => {
    w = new CliWorld({ agents: { ...HAPPY, review: [reviewRun({}, [{ sh: "touch new.txt && echo x >> ok.txt && git rev-parse --abbrev-ref HEAD" }])] } });
    w.tick();
    w.ok(["approve", "issue-1", "spec-approved"]);
    w.tick();
    const t = w.tick();
    const at = t.indexOf("  | $ touch new.txt && echo x >> ok.txt && git rev-parse --abbrev-ref HEAD");
    expect(t[at + 1]).toBe("  |   HEAD"); // detached
    expect(entryLines(t).some((l) => / evidence review ok /.test(l))).toBe(true);
    expect(git(["show", "story/issue-1:ok.txt"], { cwd: w.repo }).trim()).toBe("ok");
    expect(existsSync(join(w.state, "worktrees", "issue-1", "new.txt"))).toBe(false);
  }, 60_000);
});

describe("the tick (SPEC §12)", () => {
  test("GOLDENS 17: the wait limit runs on FLAIWHEEL_NOW; the approved escalation restarts the wait clock", () => {
    w = new CliWorld({ agents: HAPPY });
    upToReadyApproved(w);
    w.ok(["approve", "issue-1", "ready-approved"]);
    expect(entryLines(w.tick()).at(-1)).toBe("issue-1:34 runtime waiting merged for world · PR #1");
    expect(w.waitingMd()).toContain("PR #1");
    const now = Date.now();
    w.now = new Date(now + 4 * 86_400_000).toISOString();
    expect(entryLines(w.tick())).toEqual(["issue-1:35 runtime escalated merged waited 3d for the world (PR #1 not merged)", "issue-1:36 runtime waiting escalation for owner"]);
    expect(w.ok(["approve", "issue-1", "escalation"])).toEqual(["approved escalation (issue-1:37)"]);
    expect(w.tick()).toEqual(["nothing to do"]);
    w.now = new Date(now + 6 * 86_400_000).toISOString();
    expect(w.tick()).toEqual(["nothing to do"]);
    w.ok(["world", "merge", "1"]);
    expect(entryLines(w.tick())).toEqual([
      "issue-1:38 world observed issue #1 (left the list)",
      "issue-1:39 world observed pr-merged #1 · merged",
      "issue-1:40 runtime issue.closed merged",
    ]);
  }, 90_000);

  test("waiting.md lists what waits for the owner newest first", () => {
    w = new CliWorld({
      issues: {
        1: { title: "Add ok file", labels: ["flaiwheel", "policy:story"], assignee: "you" },
        2: { title: "Add another file", labels: ["flaiwheel", "policy:story"], assignee: "you" },
      },
      agents: { spec: [SPEC_RUN, SPEC_RUN] },
    });
    w.tick();
    const owner = w.waitingMd().split("\n").filter((l) => l.startsWith("- "));
    expect(owner.map((l) => l.split(" ").slice(1, 3).join(" "))).toEqual(["issue-2 spec-approved", "issue-1 spec-approved"]);
  }, 60_000);

  test("the policy label picks the policy; a visible issue that can't run is observed and not started", () => {
    w = new CliWorld({
      issues: {
        1: { title: "Add ok file", labels: ["flaiwheel", "policy:hotfix"], assignee: "you" },
        2: { title: "Someone else's", labels: ["flaiwheel", "policy:story"], assignee: "bob" },
        3: { title: "Two", labels: ["flaiwheel", "policy:story", "policy:hotfix"], assignee: "you" },
        4: { title: "Not flaiwheel's", labels: ["policy:story"], assignee: "you" },
      },
      agents: HAPPY,
    });
    const first = entryLines(w.tick()).filter((l) => / (observed issue|issue\.started) /.test(l));
    expect(first).toEqual([
      "issue-1:1 world observed issue #1 (labels flaiwheel, policy:hotfix, assignee you)",
      'issue-1:2 runtime issue.started hotfix "Add ok file" (issue #1, 10 goals pinned)',
      "issue-2:1 world observed issue #2 (labels flaiwheel, policy:story, assignee bob)",
      "issue-3:1 world observed issue #3 (labels flaiwheel, policy:story, policy:hotfix, assignee you)",
    ]);
    expect(w.kinds("issue-2")).toEqual(["observed"]);
    expect(w.kinds("issue-3")).toEqual(["observed"]);
    expect(w.kinds("issue-4")).toEqual([]);
    expect(w.ok(["policy", "match", "2"]).at(-1)).toBe("idle (not assigned to you)");
    expect(w.ok(["policy", "match", "3"]).at(-1)).toBe("idle (two policy labels: policy:story, policy:hotfix)");
    expect(w.ok(["policy", "match", "4"]).at(-1)).toBe("not visible: no flaiwheel label");

    // one policy label left: it starts, its observed entry first
    const tracker = new LocalTracker(join(w.repo, "issues"));
    const { number: _, ...three } = tracker.get(3);
    tracker.write(3, { ...three, labels: ["flaiwheel", "policy:triage"] });
    const second = entryLines(w.tick()).filter((l) => l.startsWith("issue-3:"));
    expect(second.slice(0, 2)).toEqual([
      "issue-3:2 world observed issue #3 (labels flaiwheel, policy:triage, assignee you)",
      'issue-3:3 runtime issue.started triage "Two" (issue #3, 2 goals pinned)',
    ]);
    expect(w.kinds("issue-2")).toEqual(["observed"]);
  }, 90_000);

  test("GOLDENS 10: done finishes the policy, not the issue; idle until it leaves the list, then closed by its done goal", () => {
    const answer = (content: string): ScriptStep[] => [{ write: { path: "$FLAIWHEEL_OUT/comment.md", content } }, { cli: ["end", "ok"] }];
    w = new CliWorld({
      issues: {
        1: { title: "Crash on start", labels: ["flaiwheel", "policy:triage"], assignee: "you" },
        2: { title: "Make it purple", labels: ["flaiwheel", "policy:triage"], assignee: "you" },
        3: { title: "Not mine", labels: ["flaiwheel", "policy:story"], assignee: "someone-else" },
        4: { title: "Not flaiwheel's", labels: ["policy:story"], assignee: "you" },
      },
      agents: { answer: [answer("Thanks: I can reproduce the crash on start.\n"), answer("Not planned for now.\n")] },
    });
    const first = entryLines(w.tick());
    expect(first.filter((l) => l.startsWith("issue-1:")).at(-1)).toBe("issue-1:8 runtime action.finished comment issue-1/comment/1 ok · 1 comment");
    expect(w.tick()).toEqual(["nothing to do"]);
    expect(w.ok(["status"])).toEqual([
      "issue-1  triage  finished comment · idle",
      "issue-2  triage  finished comment · idle",
      "issue-3  -       idle (not assigned to you)",
    ]);
    expect(w.ok(["status", "issue-1"])[0]).toBe('triage issue-1  "Crash on start"  finished comment · idle');
    for (const issue of ["issue-1", "issue-2", "issue-3"]) expect(w.kinds(issue)).not.toContain("issue.closed");
    expect(w.waitingMd()).toBe("");

    // closed on the tracker: it leaves the list and closes by the done goal that holds
    const tracker = new LocalTracker(join(w.repo, "issues"));
    tracker.close(1);
    expect(entryLines(w.tick())).toEqual(["issue-1:9 world observed issue #1 (left the list)", "issue-1:10 runtime issue.closed comment"]);
    expect(w.ok(["status"])[0]).toBe("issue-1  triage  closed comment");
  }, 90_000);

  test("refused policies are said every tick, yet a tick with nothing new says nothing to do", () => {
    w = new CliWorld({ policies: { "story.yaml": editedCopy("story", { goals: { nope: "{ run: lint }" } }) } });
    const t = w.tick();
    expect(t[0]).toMatch(/^policies refused, no issue started: /);
    expect(t.at(-1)).toBe("nothing to do");
    expect(w.kinds()).toEqual([]);
  });

  test("a long multi-byte issue: the body is in inputs/issue.md, whole; the brief carries none of it", () => {
    const body = "é".repeat(6000); // 12 000 bytes, 6000 characters
    w = new CliWorld({ issues: { 1: { title: "Add ok file", labels: ["flaiwheel", "policy:story"], assignee: "you", body } }, agents: HAPPY });
    w.tick();
    const brief = readFileSync(join(w.state, "runs", "issue-1-r1", "brief.md"));
    expect(brief.length).toBeLessThanOrEqual(4096);
    const text = brief.toString("utf8");
    expect(text).not.toContain("é");
    expect(text).toContain("## How to end");
    expect(readFileSync(join(w.state, "runs", "issue-1-r1", "inputs", "issue.md"), "utf8")).toContain(body);
  }, 60_000);

  test("past 8 KB nothing is cut: cannot launch, no run.started, nothing in the journal, the run stays planned", () => {
    // a do: past 600 bytes is cut to 300 and do.md; only many skill hints can grow a brief this far
    const skills = Array.from({ length: 200 }, (_, i) => `s${String(i).padStart(3, "0")}-checks-one-more-thing`);
    const spec = editedCopy("story", { goals: { spec: `{ make: spec.md, by: writer, skills: [${skills.join(", ")}], do: "${"Mind the edge cases. ".repeat(500)}" }` } });
    w = new CliWorld({ agents: HAPPY, policies: { "story.yaml": spec } });
    const t = w.tick();
    const note = t.find((l) => l.startsWith("cannot launch issue-1-r1: "));
    expect(note).toMatch(/^cannot launch issue-1-r1: the brief is \d+ bytes, over 8 KB \(8192\)$/);
    expect(Number(/is (\d+) bytes/.exec(note!)![1])).toBeGreaterThan(8192);
    expect(w.kinds()).toEqual(["observed", "issue.started", "observed", "run.planned"]);
    expect(existsSync(join(w.state, "runs", "issue-1-r1", "brief.md"))).toBe(false);
    expect(existsSync(join(w.state, "copies", "issue-1-r1"))).toBe(false);
    expect(w.tick().find((l) => l.startsWith("cannot launch "))).toBe(note);
    expect(w.kinds()).toHaveLength(4);
  }, 60_000);
});
