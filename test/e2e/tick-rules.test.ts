/**
 * Runtime rules through the CLI (SPEC §10.3, §10.5, §12), each with the smallest scenario that shows it: owner
 * authority from inside a run or a check, the subject lock under contention, status of failed goals and the
 * rework count, questions and answers, the run env, the judge's read-only snapshot, the wait limit on
 * FLAIWHEEL_NOW, waiting.md order, the brief's byte cap.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readJournal } from "../../src/journal/index.ts";
import { openRuntime, subjectContext, type Runtime } from "../../src/runtime/repo.ts";
import { takeSubjectLock } from "../../src/runtime/subject-lock.ts";
import { Tick } from "../../src/runtime/tick.ts";
import { homePaths } from "../../src/util/fs.ts";
import { git } from "../../src/util/git.ts";
import { CLI, CliWorld, entryLines, HAPPY } from "../helpers/cli-world.ts";
import { makeTmp } from "../helpers/tmp.ts";

let w: CliWorld | undefined;
const cleanups: (() => void)[] = [];
afterEach(() => {
  w?.cleanup();
  w = undefined;
  for (const c of cleanups.splice(0)) c();
});

const SHED = "env -u FLAIWHEEL_RUN -u FLAIWHEEL_SUBJECT -u FLAIWHEEL_BRIEF";

function remoteBase(world: CliWorld): string {
  return git(["ls-remote", "origin", "refs/heads/main"], { cwd: world.repo }).split(/\s/)[0]!;
}

/** tick · approve spec-approved · tick · tick: the subject waits for ready-approved (GOLDENS 1 up to issue-1:25). */
function upToReadyApproved(world: CliWorld, env: Record<string, string> = {}): void {
  world.tick(env);
  world.ok(["approve", "issue-1", "spec-approved"]);
  world.tick(env);
  world.tick(env);
  world.tick(env); // the PR body (pr-delivery's description), then the PR
}

describe("owner authority from inside a run (SPEC §10.5)", () => {
  test("a run that drops all three run variables still can't call owner or world commands", () => {
    w = new CliWorld({
      agents: {
        ...HAPPY,
        writer: [
          [
            { sh: `${SHED} flaiwheel approve issue-1 spec-approved` },
            { sh: `${SHED} flaiwheel world push-base pwn.txt x` },
            // its own process group and another cwd: the ancestry still leads to the run
            { sh: `cd / && ${SHED} perl -e 'setpgrp(0,0); exec @ARGV' flaiwheel world push-base pwn.txt x` },
            { sh: `${SHED} flaiwheel status` },
            ...HAPPY.writer![0]!,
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
    expect(w.kinds()).toEqual(["observed", "subject.started", "observed", "run.planned", "run.started", "run.ended", "evidence", "waiting"]);
    // once the run is over, the owner is the owner again
    expect(w.ok(["approve", "issue-1", "spec-approved"])[0]).toMatch(/\(issue-1:9\)$/);
  }, 60_000);

  test("while an approval waits, a rework builder can't forge `decided` (the reviewer's GOLDENS 13 case)", () => {
    w = new CliWorld({
      agents: {
        ...HAPPY,
        builder: [
          HAPPY.builder![0]!,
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
    const pwn = `env -u FLAIWHEEL_CHECK -u FLAIWHEEL_SUBJECT -u FLAIWHEEL_BRIEF FLAIWHEEL_HOME="$H" ${JSON.stringify(process.execPath)} ${JSON.stringify(CLI)} world push-base pwn.txt x; grep -qx ok ok.txt\n`;
    w = new CliWorld({
      agents: {
        ...HAPPY,
        builder: [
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
    // the check's env has no FLAIWHEEL_HOME; the script is given it, as an agent that knows the home could
    const env = { H: w.home };
    upToReadyApproved(w, env);
    // the base moves: the tick itself runs the tests again at the merged tree (GOLDENS 11), outside any run
    w.ok(["world", "push-base", "other.txt", "x"]);
    const base = remoteBase(w);
    const t = entryLines(w.tick(env));
    expect(t.some((l) => / runtime evidence tests ok · tree [0-9a-f]+$/.test(l))).toBe(true);
    expect(remoteBase(w)).toBe(base);
    const logs = readdirSync(join(w.home, "logs")).filter((f) => f.includes("-tests-"));
    // the agent's check (inside the run) and the tick's own (its group in checkouts/…/<log>.pid)
    expect(logs.some((f) => f.startsWith("issue-1-r2-"))).toBe(true);
    expect(logs.some((f) => f.startsWith("issue-1-tests-"))).toBe(true);
    for (const f of logs) expect(readFileSync(join(w.home, "logs", f), "utf8")).toContain("refused: world is an owner command");
    // the pid files go with their checks
    expect(existsSync(join(w.home, "checkouts")) ? readdirSync(join(w.home, "checkouts")) : []).toEqual([]);
  }, 90_000);
});

describe("the subject lock (SPEC §12: one tick per subject)", () => {
  test("taking over a dead holder's lock: of many ticks at once, exactly one gets it", async () => {
    const tmp = makeTmp();
    cleanups.push(tmp.cleanup);
    const paths = homePaths(tmp.dir);
    const dead = Bun.spawnSync(["true"]).pid;
    const lock = paths.lock("issue-1").replace(/\.lock$/, ".tick.lock");
    const go = join(tmp.dir, "go");
    mkdirSync(paths.journalsDir, { recursive: true });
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
    const paths = homePaths(tmp.dir);
    const release = takeSubjectLock(paths, "issue-1");
    expect(release).toBeDefined();
    expect(takeSubjectLock(paths, "issue-1")).toBeUndefined();
    release!();
    const again = takeSubjectLock(paths, "issue-1");
    expect(again).toBeDefined();
    again!();
  });

  test("two ticks at once: the subject is worked once", async () => {
    w = new CliWorld({ agents: { ...HAPPY, writer: [[{ sleep: 500 }, ...HAPPY.writer![0]!]] } });
    const world = w;
    const procs = [0, 1].map(() => Bun.spawn([process.execPath, CLI, "tick"], { cwd: world.repo, env: world.env(), stdout: "pipe", stderr: "pipe" }));
    const codes = await Promise.all(procs.map((p) => p.exited));
    expect(codes).toEqual([0, 0]);
    expect(w.kinds()).toEqual(["observed", "subject.started", "observed", "run.planned", "run.started", "run.ended", "evidence", "waiting"]);
    expect(w.tick()).toEqual(["nothing to do"]);
  }, 60_000);
});

describe("status", () => {
  test("a failed goal names its producer, run and diff (GOLDENS 4)", () => {
    w = new CliWorld({
      team: "overlays:\n  - limits: { rework: 1 }\n",
      agents: {
        ...HAPPY,
        builder: [
          HAPPY.builder![0]!,
          [{ write: { path: "ok.txt", content: "ok\n\n" } }, { commit: "fix F1" }, { cli: ["check", "tests"] }, { cli: ["end", "ok"] }],
        ],
        judge: [[{ cli: ["finding", "ok.txt has no trailing newline check", "--blocking"] }, { cli: ["end", "ok"] }], [{ cli: ["end", "ok"] }]],
      },
    });
    w.tick();
    w.ok(["approve", "issue-1", "spec-approved"]);
    for (let i = 0; i < 5; i++) w.tick();
    const lines = entryLines(w.ok(["journal", "issue-1"]));
    expect(lines.at(-2)).toBe("issue-1:31 runtime escalated rework limit 1 reached: review failed (F1 open)");
    const status = w.ok(["status", "issue-1"]);
    expect(status[0]).toBe('story issue-1  "Add ok file"  overlays: team.yaml#1  rework 1 of 1');
    const review = status.find((l) => l.startsWith("  review "));
    expect(review).toMatch(/^ {2}review {10}✗ judge issue-1-r5 · [0-9a-f]+ · F1 open \(blocking\) · rework 1 of 1$/);
    const d2 = w.entries().flatMap((e) => (e.kind === "evidence" && e.data.goal === "code" ? [e.data.product.diff] : [])).at(-1);
    expect(review).toContain(`· ${d2} ·`);
    expect(status).toContain("  pr              ○ needs review");
    expect(status.at(-1)).toBe("  escalation      ⏸ waiting for you: rework limit 1 reached -> flaiwheel approve|reject issue-1 escalation");
  }, 120_000);

  test("after a crash the header shows the rework count, which the crash didn't raise (GOLDENS 5)", () => {
    w = new CliWorld({ agents: { ...HAPPY, builder: [[{ exit: 1 }], HAPPY.builder![0]!] } });
    w.tick();
    expect(w.ok(["status", "issue-1"])[0]).toBe('story issue-1  "Add ok file"  overlays: none');
    w.ok(["approve", "issue-1", "spec-approved"]);
    w.tick();
    expect(w.ok(["status", "issue-1"])[0]).toBe('story issue-1  "Add ok file"  overlays: none  rework 0 of 2');
  }, 60_000);

  test("after a rejection the header shows the rework count, which the rejection didn't raise (GOLDENS 14)", () => {
    w = new CliWorld({ agents: { ...HAPPY, writer: [HAPPY.writer![0]!, HAPPY.writer![0]!] } });
    w.tick();
    expect(w.ok(["reject", "issue-1", "spec-approved", "--note", "also handle an empty file"])[0]).toMatch(/^rejected spec-approved · spec [0-9a-f]+ \(issue-1:9\)$/);
    const failed = w.ok(["status", "issue-1"]).find((l) => l.startsWith("  spec-approved "));
    expect(failed).toMatch(/^ {2}spec-approved {3}✗ owner · spec [0-9a-f]+ · rejected \("also handle an empty file"\)$/);
    w.tick();
    expect(w.ok(["status", "issue-1"])[0]).toBe('story issue-1  "Add ok file"  overlays: none  rework 0 of 2');
  }, 60_000);
});

describe("questions (SPEC §11 ask, answer)", () => {
  test("a run asks and ends waiting; the owner answers through the CLI; the goal is planned again", () => {
    w = new CliWorld({
      agents: { ...HAPPY, writer: [[{ cli: ["ask", "Should ok.txt end with a newline?"] }, { cli: ["end", "waiting"] }], HAPPY.writer![0]!] },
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
    expect(t2[0]).toBe(`issue-1:${n + 2} runtime run.planned issue-1-r2 writer for spec: retry after the owner answered issue-1-r1`);
    expect(w.waitingMd()).not.toContain("question");
    const again = w.run(["answer", "issue-1", "more"]);
    expect(again.code).toBe(3);
  }, 60_000);
});

describe("the run (SPEC §10.1, §10.3)", () => {
  test("its env: the five FLAIWHEEL_* variables, the shim first on PATH, the caller's CLAUDECODE/CLAUDE_CODE_* dropped", () => {
    w = new CliWorld({
      agents: { ...HAPPY, writer: [[{ sh: "env | grep -E '^(FLAIWHEEL_|CLAUDE)' | sort; command -v flaiwheel" }, ...HAPPY.writer![0]!]] },
    });
    const t = w.tick({ CLAUDECODE: "1", CLAUDE_CODE_ENTRYPOINT: "cli" });
    const out = t.filter((l) => l.startsWith("  |   ")).map((l) => l.slice(6));
    const home = w.home;
    for (const v of [
      `FLAIWHEEL_HOME=${home}`,
      "FLAIWHEEL_RUN=issue-1-r1",
      "FLAIWHEEL_SUBJECT=issue-1",
      `FLAIWHEEL_REPO=${w.repo}`,
      `FLAIWHEEL_BRIEF=${home}/runs/issue-1-r1/brief.md`,
      `${home}/runs/issue-1-r1/bin/flaiwheel`,
    ]) {
      expect(out).toContain(v);
    }
    // SPEC §10.3: the calling session's CLAUDECODE / CLAUDE_CODE_* variables
    expect(out.filter((l) => /^(CLAUDECODE|CLAUDE_CODE_)/.test(l))).toEqual([]);
  }, 60_000);

  test("a judge's snapshot is read-only and detached at the code's head", () => {
    w = new CliWorld({
      agents: {
        ...HAPPY,
        judge: [[{ sh: "touch new.txt" }, { sh: "echo x >> ok.txt" }, { sh: "git rev-parse --abbrev-ref HEAD; git rev-parse HEAD^{tree}" }, { cli: ["end", "ok"] }]],
      },
    });
    w.tick();
    w.ok(["approve", "issue-1", "spec-approved"]);
    w.tick();
    const t = w.tick();
    const i = t.indexOf("  | $ touch new.txt");
    expect(t[i + 2]).toBe("  |   [exit 1]");
    const j = t.indexOf("  | $ echo x >> ok.txt");
    expect(t[j + 2]).toBe("  |   [exit 1]");
    const k = t.indexOf("  | $ git rev-parse --abbrev-ref HEAD; git rev-parse HEAD^{tree}");
    expect(t[k + 1]).toBe("  |   HEAD");
    const code = w.entries().flatMap((e) => (e.kind === "evidence" && e.data.goal === "code" ? [e.data.product.tree] : [])).at(-1);
    expect(t[k + 2]).toBe(`  |   ${code}`);
    expect(entryLines(t).find((l) => l.includes("run.started issue-1-r3"))).toBe(`issue-1:17 runtime run.started issue-1-r3 judge (scripted, snapshot at ${code})`);
  }, 60_000);
});

describe("the tick (SPEC §12)", () => {
  test("GOLDENS 17: the wait limit runs on FLAIWHEEL_NOW; the approved escalation restarts the wait clock", () => {
    w = new CliWorld({ agents: HAPPY });
    upToReadyApproved(w);
    w.ok(["approve", "issue-1", "ready-approved"]);
    expect(entryLines(w.tick()).at(-1)).toBe("issue-1:34 runtime waiting merged for world · PR #1");
    expect(w.waitingMd()).toContain("# Waiting on the world\n\n- issue-1 merged · PR #1");
    const now = Date.now();
    w.now = new Date(now + 4 * 86_400_000).toISOString();
    expect(entryLines(w.tick())).toEqual(["issue-1:35 runtime escalated merged waited 3d for the world (PR #1 not merged)", "issue-1:36 runtime waiting escalation for owner"]);
    expect(w.ok(["approve", "issue-1", "escalation"])).toEqual(["approved escalation (issue-1:37)"]);
    expect(w.tick()).toEqual(["nothing to do"]);
    w.now = new Date(now + 6 * 86_400_000).toISOString();
    expect(w.tick()).toEqual(["nothing to do"]);
    w.ok(["world", "merge", "1"]);
    expect(entryLines(w.tick())).toEqual(["issue-1:38 world observed pr-merged #1 · merged", "issue-1:39 runtime subject.closed merged"]);
  }, 90_000);

  test("waiting.md lists what waits for the owner newest first", () => {
    w = new CliWorld({
      issues: {
        1: { title: "Add ok file", labels: ["flaiwheel"], assignee: "you" },
        2: { title: "Add another file", labels: ["flaiwheel"], assignee: "you" },
      },
      agents: { writer: [HAPPY.writer![0]!, HAPPY.writer![0]!] },
    });
    w.tick();
    const owner = w.waitingMd().split("\n").filter((l) => l.startsWith("- "));
    expect(owner.map((l) => l.split(" ").slice(1, 3).join(" "))).toEqual(["issue-2 spec-approved", "issue-1 spec-approved"]);
  }, 60_000);

  test("refused policies are said every tick, yet a tick with nothing new says nothing to do", () => {
    w = new CliWorld({ team: "overlays: [ { goals: { nope: { by: nobody } } } ]\n" });
    const t = w.tick();
    expect(t[0]).toMatch(/^policies refused, no subject started: /);
    expect(t.at(-1)).toBe("nothing to do");
    expect(w.kinds()).toEqual([]);
  });

  test("a long multi-byte issue: the body is in inputs/issue.md, whole; the brief carries none of it (D8)", () => {
    const body = "é".repeat(6000); // 12 000 bytes, 6000 characters
    w = new CliWorld({ issues: { 1: { title: "Add ok file", labels: ["flaiwheel"], assignee: "you", body } } });
    w.tick();
    const brief = readFileSync(join(w.home, "runs", "issue-1-r1", "brief.md"));
    expect(brief.length).toBeLessThanOrEqual(4096);
    const text = brief.toString("utf8");
    expect(text).not.toContain("é");
    expect(text).toContain("## How to end");
    expect(readFileSync(join(w.home, "runs", "issue-1-r1", "inputs", "issue.md"), "utf8")).toContain(body);
  }, 60_000);
});

/** A hand-made started subject: `observed issue` and `subject.started` under story, issue #1's (a child shares it). */
function handMade(rt: Runtime, subject: string, issue: number): void {
  const graph = rt.load.policies.find((p) => p.name === "story")!.graph!;
  const j = subjectContext(rt, subject).journal;
  j.append("world", { kind: "observed", data: { sensor: "issue", key: String(issue), value: { labels: ["flaiwheel"], assignee: "you" } } });
  j.append("runtime", { kind: "subject.started", data: { policy: "story", graph, issue, title: `subject ${subject}`, owner: "you" } });
}

describe("child subjects issue-<n>-<slice> (fan-out experiment)", () => {
  test("open() orders issue-1, issue-1-s1, issue-1-s2, issue-1-s10, issue-2", () => {
    w = new CliWorld();
    const rt = openRuntime(w.env(), w.repo);
    for (const [id, n] of [["issue-2", 2], ["issue-1-s10", 1], ["issue-1-s2", 1], ["issue-1", 1], ["issue-1-s1", 1]] as const) handMade(rt, id, n);
    const t = new Tick(rt, () => {});
    try {
      for (const id of ["issue-2", "issue-1-s10", "issue-1-s2", "issue-1", "issue-1-s1"]) expect(t.subject(id)).toBeDefined();
      expect(t.open().map((c) => c.subject)).toEqual(["issue-1", "issue-1-s1", "issue-1-s2", "issue-1-s10", "issue-2"]);
    } finally {
      t.release();
    }
  });

  test("reject issue-1-s1 escalation is accepted by the owner command", () => {
    w = new CliWorld();
    const rt = openRuntime(w.env(), w.repo);
    handMade(rt, "issue-1-s1", 1);
    const j = subjectContext(rt, "issue-1-s1").journal;
    j.append("runtime", { kind: "escalated", data: { reason: "run issue-1-s1-r1 stuck: no way" } });
    j.append("runtime", { kind: "waiting", data: { goal: "escalation", who: "owner", versions: {} } });
    expect(w.ok(["reject", "issue-1-s1", "escalation", "--note", "drop it"])).toEqual(["rejected escalation (issue-1-s1:5)"]);
    const last = readJournal(homePaths(w.home), "issue-1-s1").at(-1)!;
    expect(last).toMatchObject({ subject: "issue-1-s1", author: "owner", kind: "decided", data: { goal: "escalation", verdict: "reject" } });
    // the tick sees the child journal and closes it abandoned
    expect(entryLines(w.tick()).filter((l) => l.startsWith("issue-1-s1:"))).toEqual([
      expect.stringMatching(/^issue-1-s1:6 world observed base main [0-9a-f]+$/),
      "issue-1-s1:7 runtime subject.closed abandoned",
    ]);
  }, 60_000);
});
