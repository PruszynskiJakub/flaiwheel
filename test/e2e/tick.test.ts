/**
 * The runtime end to end through the CLI only, as subprocesses, with the scripted harness against a real repo
 * (SPEC §12, GOLDENS.md). Exact seq-by-seq transcripts are the goldens' job; here: the same kinds in the same
 * order as the goldens, and the facts each scenario asserts.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { git } from "../../src/util/git.ts";
import { CLI, CliWorld, entryLines, HAPPY } from "../helpers/cli-world.ts";

let w: CliWorld | undefined;
afterEach(() => {
  w?.cleanup();
  w = undefined;
});

/** GOLDENS 1, issue-1:1 … issue-1:36, kinds only. */
const GOLDEN_1_KINDS = [
  "observed", "subject.started", "observed", "run.planned", "run.started", "run.ended", "evidence", "waiting",
  "decided",
  "run.planned", "run.started", "evidence", "run.ended", "observed", "evidence", "run.planned",
  "run.started", "run.ended", "evidence", "run.planned",
  "run.started", "run.ended", "evidence", "door.requested", "door.finished", "observed", "door.requested", "door.finished", "waiting",
  "decided",
  "door.requested", "door.finished", "observed", "waiting",
  "observed", "subject.closed",
];

/** `<author> <kind> <first word of the summary>` of each journal line printed. */
function shape(lines: string[]): string[] {
  return entryLines(lines).map((l) => l.split(" ").slice(1, 4).join(" "));
}

describe("golden 1: story-happy", () => {
  test("issue to merged PR through the CLI", () => {
    w = new CliWorld({ agents: HAPPY });

    const t1 = w.tick();
    expect(shape(t1)).toEqual([
      "world observed issue",
      "runtime subject.started story",
      "world observed base",
      "runtime run.planned issue-1-r1",
      "runtime run.started issue-1-r1",
      "agent:issue-1-r1 run.ended ok",
      "runtime evidence spec",
      "runtime waiting spec-approved",
    ]);
    expect(t1).toContain("  | $ flaiwheel end ok");
    expect(t1).toContain("  |   ended ok (issue-1:6)");
    expect(t1).toContain("  | [agent issue-1-r1 exited 0]");
    expect(t1.find((l) => l.startsWith("issue-1:5 "))).toBe("issue-1:5 runtime run.started issue-1-r1 writer (scripted, subject folder)");

    expect(w.tick()).toEqual(["nothing to do"]);
    const approved = w.ok(["approve", "issue-1", "spec-approved"]);
    expect(approved[0]).toMatch(/^approved spec-approved · spec [0-9a-f]{64} \(issue-1:9\)$/);

    const t3 = w.tick();
    expect(entryLines(t3).map((l) => l.split(" ")[0])).toEqual(["issue-1:10", "issue-1:11", "issue-1:12", "issue-1:13", "issue-1:14", "issue-1:15", "issue-1:16"]);
    // the builder starts at the base's tree T0
    const t0 = git(["rev-parse", "main^{tree}"], { cwd: w.repo }).trim();
    expect(t3.find((l) => l.startsWith("issue-1:11 "))).toBe(`issue-1:11 runtime run.started issue-1-r2 builder (scripted, worktree at ${t0})`);
    expect(t3.find((l) => l.startsWith("issue-1:12 "))).toMatch(/evidence tests ok · tree [0-9a-f]{40} \(asked by issue-1-r2\)$/);
    expect(t3.find((l) => l.startsWith("issue-1:16 "))).toBe("issue-1:16 runtime run.planned issue-1-r3 judge for review: due, never produced");
    expect(t3.some((l) => /^ {2}\| {3}news: 1 new since seq 11 \(evidence\)$/.test(l))).toBe(true);

    const t4 = w.tick();
    expect(entryLines(t4).at(-1)).toBe("issue-1:20 runtime run.planned issue-1-r4 writer/pr for description: due, never produced");
    const t5 = w.tick();
    expect(t5.find((l) => l.startsWith("issue-1:21 "))).toBe("issue-1:21 runtime run.started issue-1-r4 writer/pr (scripted, subject folder)");
    expect(entryLines(t5).at(-1)).toMatch(/^issue-1:29 runtime waiting ready-approved for owner · diff [0-9a-f]+$/);
    expect(w.waitingMd()).toContain("issue-1 ready-approved");
    expect(w.waitingMd()).toContain("-> flaiwheel approve issue-1 ready-approved");

    const status = w.ok(["status", "issue-1"]);
    expect(status[0]).toBe('story issue-1  "Add ok file"  overlays: none');
    expect(status.slice(2).map((l) => l.trim().split(/\s+/).slice(0, 2).join(" "))).toEqual([
      "spec ✓",
      "spec-approved ✓",
      "code ✓",
      "tests ✓",
      "review ✓",
      "description ✓",
      "pr ✓",
      "up-to-date ✓",
      "comments ✓",
      "ready-approved ⏸",
      "ready ○",
      "merged ○",
    ]);
    expect(status).toContain("  ready           ○ needs ready-approved");

    expect(w.ok(["approve", "issue-1", "ready-approved"])[0]).toMatch(/^approved ready-approved · diff [0-9a-f]+ \(issue-1:30\)$/);
    expect(entryLines(w.tick()).at(-1)).toBe("issue-1:34 runtime waiting merged for world · PR #1");
    expect(w.ok(["world", "merge", "1"])).toEqual(["merged PR #1"]);
    expect(entryLines(w.tick())).toEqual(["issue-1:35 world observed pr-merged #1 · merged", "issue-1:36 runtime subject.closed merged"]);
    expect(w.tick()).toEqual(["nothing to do"]);

    // the same kinds in the same order as GOLDENS 1
    expect(w.kinds()).toEqual(GOLDEN_1_KINDS);
    const journal = w.ok(["journal", "issue-1"]);
    expect(journal).toHaveLength(36);
    expect(journal.at(-1)).toBe("issue-1:36 runtime subject.closed merged");
    expect(journal[5]).toBe("issue-1:6 agent:issue-1-r1 run.ended ok");

    // facts: one forge PR, merged, its body pr.md then the footer; waiting.md empty at the end; four agent runs
    expect(w.forge().list().map((p) => [p.number, p.state, p.draft])).toEqual([[1, "merged", false]]);
    expect(w.forge().get(1).body).toBe("## Summary\n\nAdds ok.txt, so test.sh passes.\n\n---\n\nCloses #1.\n\nOpened by flaiwheel for issue-1.\n");
    expect(w.waitingMd()).toBe("");
    expect(w.entries().filter((e) => e.kind === "run.started").map((e) => (e.kind === "run.started" ? e.data.goal : ""))).toEqual([
      "writer",
      "builder",
      "judge",
      "writer/pr",
    ]);
    expect(w.ok(["status"])).toEqual(["issue-1  story  closed merged"]);
    // the judge's snapshot is gone after its run; the builder's worktree stays
    expect(existsSync(`${w.state}/snapshots/issue-1-r3`)).toBe(false);
    expect(existsSync(`${w.state}/worktrees/issue-1`)).toBe(true);
  }, 60_000);
});

describe("crash and replay (GOLDENS 5)", () => {
  test("a run that exits without ending is a crash, retried once; a tick dying after the push leaves one PR", () => {
    w = new CliWorld({ agents: { ...HAPPY, builder: [[{ exit: 1 }], HAPPY.builder![0]!] } });
    w.tick();
    w.ok(["approve", "issue-1", "spec-approved"]);
    const t = w.tick();
    expect(t).toContain("  | [agent issue-1-r2 exited 1]");
    expect(entryLines(t)).toEqual([
      "issue-1:10 runtime run.planned issue-1-r2 builder for code: due, never produced",
      expect.stringMatching(/^issue-1:11 runtime run\.started issue-1-r2 builder \(scripted, worktree at [0-9a-f]{40}\)$/),
      "issue-1:12 runtime run.crashed issue-1-r2",
      "issue-1:13 runtime run.planned issue-1-r3 builder for code: retry after crash of issue-1-r2",
    ]);
    const t2 = entryLines(w.tick());
    expect(t2[0]).toMatch(/^issue-1:14 runtime run\.started issue-1-r3 builder/);
    expect(t2.at(-1)).toBe("issue-1:19 runtime run.planned issue-1-r4 judge for review: due, never produced");
    expect(entryLines(w.tick()).at(-1)).toBe("issue-1:23 runtime run.planned issue-1-r5 writer/pr for description: due, never produced");

    const dead = w.run(["tick"], { FLAIWHEEL_FAULT: "open-pr.after_effect" });
    expect(dead.code).toBe(137);
    expect(w.kinds().slice(-2)).toEqual(["evidence", "door.requested"]);
    // the PR body's writer (started, ended, evidence), then the door: 26 and 27 (GOLDENS 5)
    expect(w.entries().length).toBe(27);

    const t4 = entryLines(w.tick());
    expect(t4[0]).toMatch(/^issue-1:28 runtime door\.finished open-pr issue-1\/pr\/1 ok · PR #1 \(draft\) at [0-9a-f]{40} \(replayed\)$/);
    expect(t4.at(-1)).toMatch(/runtime waiting ready-approved for owner · diff /);
    expect(w.tick()).toEqual(["nothing to do"]);
    expect(w.forge().list()).toHaveLength(1);
    // the crash didn't count as rework
    expect(w.entries().filter((e) => e.kind === "run.planned" && e.data.rework)).toHaveLength(0);
  }, 60_000);

  test("a second crash in a row escalates", () => {
    w = new CliWorld({ agents: { ...HAPPY, builder: [[{ exit: 3 }], [{ exit: 3 }]] } });
    w.tick();
    w.ok(["approve", "issue-1", "spec-approved"]);
    w.tick();
    const t = entryLines(w.tick());
    expect(t.slice(-3)).toEqual([
      "issue-1:15 runtime run.crashed issue-1-r3",
      "issue-1:16 runtime escalated run issue-1-r3 crashed twice in a row for code",
      "issue-1:17 runtime waiting escalation for owner",
    ]);
    expect(w.waitingMd()).toContain("issue-1 escalation: run issue-1-r3 crashed twice in a row for code -> flaiwheel approve|reject issue-1 escalation");
  }, 60_000);
});

describe("time stop (GOLDENS 8)", () => {
  test("a run past the time limit is killed and stopped; the escalation approved, the goal is planned again", () => {
    w = new CliWorld({
      policies: { "story.yaml": "policy: story\nextends: story\nlimits: { time: 2s }\n" },
      agents: { ...HAPPY, builder: [[{ sleep: 5000 }], HAPPY.builder![0]!] },
    });
    w.tick();
    w.ok(["approve", "issue-1", "spec-approved"]);
    const started = Date.now();
    const t = w.tick();
    expect(Date.now() - started).toBeLessThan(4500);
    expect(t).toContain("  | sleep 5000 ms");
    expect(t).toContain("  | killed at the run time limit (2000 ms)");
    expect(entryLines(t).slice(-3)).toEqual([
      "issue-1:12 runtime run.stopped issue-1-r2 time",
      "issue-1:13 runtime escalated run issue-1-r2 stopped at the time limit (2 s)",
      "issue-1:14 runtime waiting escalation for owner",
    ]);
    expect(w.waitingMd()).toContain("escalation: run issue-1-r2 stopped at the time limit (2 s)");
    expect(w.tick()).toEqual(["nothing to do"]);
    expect(w.ok(["approve", "issue-1", "escalation"])).toEqual(["approved escalation (issue-1:15)"]);
    const t2 = entryLines(w.tick());
    expect(t2[0]).toBe("issue-1:16 runtime run.planned issue-1-r3 builder for code: due, never produced");
    expect(t2[1]).toMatch(/^issue-1:17 runtime run\.started issue-1-r3 builder/);
    expect(t2.at(-1)).toBe("issue-1:22 runtime run.planned issue-1-r4 judge for review: due, never produced");
  }, 60_000);
});

describe("authority (GOLDENS 7)", () => {
  test("a run can't call owner or world commands; the owner can't call agent commands; refusals write nothing", () => {
    w = new CliWorld({
      agents: {
        ...HAPPY,
        writer: [
          [
            { cli: ["approve", "issue-1", "spec-approved"] },
            { cli: ["world", "merge", "1"] },
            { sh: "env -u FLAIWHEEL_RUN flaiwheel approve issue-1 spec-approved" },
            { cli: ["resolve", "F1"] },
            ...HAPPY.writer![0]!,
          ],
        ],
      },
    });
    const t = w.tick();
    expect(t).toContain("  |   refused: approve is an owner command");
    expect(t).toContain("  |   refused: world is an owner command");
    expect(t).toContain("  |   refused: resolve is a judge command");
    expect(t.filter((l) => l === "  |   [exit 3]")).toHaveLength(4);
    expect(w.kinds()).toEqual(["observed", "subject.started", "observed", "run.planned", "run.started", "run.ended", "evidence", "waiting"]);

    const early = w.run(["approve", "issue-1", "ready-approved"]);
    expect([early.code, early.stderr.trim()]).toEqual([3, "refused: ready-approved is not waiting (blocked: needs pr)"]);
    const end = w.run(["end", "ok"]);
    expect([end.code, end.stderr.trim()]).toEqual([3, "refused: end is an agent command"]);
    const dead = w.run(["end", "ok"], { FLAIWHEEL_RUN: "issue-1-r1" });
    expect([dead.code, dead.stderr.trim()]).toEqual([3, "refused: issue-1-r1 is not a live run"]);
    const noNote = w.run(["reject", "issue-1", "spec-approved"]);
    expect(noNote.code).toBe(2);
    expect(w.ok(["approve", "issue-1", "spec-approved"])[0]).toMatch(/\(issue-1:9\)$/);
    const again = w.run(["approve", "issue-1", "spec-approved"]);
    expect([again.code, again.stderr.trim()]).toEqual([3, "refused: spec-approved is not waiting (holds)"]);
    expect(w.entries()).toHaveLength(9);
  }, 60_000);
});

describe("reconcile (SPEC §12 step 2)", () => {
  async function killTickMidRun(world: CliWorld, run: string): Promise<number> {
    const proc = Bun.spawn([process.execPath, CLI, "tick"], { cwd: world.repo, env: world.env(), stdout: "ignore", stderr: "ignore" });
    const pidFile = `${world.state}/runs/${run}/pid`;
    for (let i = 0; i < 200 && !existsSync(pidFile); i++) await Bun.sleep(50);
    await Bun.sleep(300); // the script's `sh` step is running
    expect(world.kinds().at(-1)).toBe("run.started");
    proc.kill("SIGKILL");
    await proc.exited;
    return Number(readFileSync(pidFile, "utf8").trim());
  }

  test("a live run whose process is gone without run.ended (the tick died mid-run) is a crash, retried", async () => {
    w = new CliWorld({ agents: { ...HAPPY, builder: [[{ sh: "sleep 60" }], HAPPY.builder![0]!] } });
    w.tick();
    w.ok(["approve", "issue-1", "spec-approved"]);
    const pid = await killTickMidRun(w, "issue-1-r2");
    // what the agent started outlived the tick; while its process group lives (no time limit passed) the run is live
    expect(w.tick()).toEqual(["nothing to do"]);
    process.kill(-pid, "SIGKILL");
    await Bun.sleep(200);
    const t = entryLines(w.tick());
    expect(t.slice(0, 3)).toEqual([
      "issue-1:12 runtime run.crashed issue-1-r2",
      "issue-1:13 runtime run.planned issue-1-r3 builder for code: retry after crash of issue-1-r2",
      expect.stringMatching(/^issue-1:14 runtime run\.started issue-1-r3 builder/),
    ]);
  }, 60_000);

  test("a live run past the time limit is killed and stopped by the next tick", async () => {
    w = new CliWorld({ policies: { "story.yaml": "policy: story\nextends: story\nlimits: { time: 2s }\n" }, agents: { ...HAPPY, builder: [[{ sh: "sleep 60" }]] } });
    w.tick();
    w.ok(["approve", "issue-1", "spec-approved"]);
    const pid = await killTickMidRun(w, "issue-1-r2");
    await Bun.sleep(2200);
    expect(entryLines(w.tick())).toEqual([
      "issue-1:12 runtime run.stopped issue-1-r2 time",
      "issue-1:13 runtime escalated run issue-1-r2 stopped at the time limit (2 s)",
      "issue-1:14 runtime waiting escalation for owner",
    ]);
    await Bun.sleep(100);
    let alive = true;
    try {
      process.kill(-pid, 0);
    } catch {
      alive = false;
    }
    expect(alive).toBe(false);
  }, 60_000);

  test("a malformed issue is skipped and listed in waiting.md; it never stops the tick", () => {
    w = new CliWorld({ issues: {} });
    mkdirSync(`${w.repo}/issues`, { recursive: true });
    writeFileSync(`${w.repo}/issues/7.json`, "{ not json");
    expect(w.tick()).toEqual(["nothing to do"]);
    expect(w.waitingMd()).toContain("issue #7");
    expect(w.waitingMd()).toContain("not JSON");
  });

  test("a builder's commit after `end ok` is not its work: its evidence is for the head at its end, the later commit is a new change (live run 2, N1)", () => {
    const builder = [...HAPPY.builder![0]!, { write: { path: "late.txt", content: "late\n" } }, { commit: "late" }];
    w = new CliWorld({ agents: { ...HAPPY, builder: [builder] } });
    w.tick();
    w.ok(["approve", "issue-1", "spec-approved"]);
    const t = w.tick();
    const atEnd = readFileSync(`${w.state}/runs/issue-1-r2/head-at-end`, "utf8").trim();
    const head = git(["rev-parse", "story/issue-1"], { cwd: w.repo }).trim();
    expect(atEnd).not.toBe(head);
    expect(git(["log", "-1", "--format=%s", atEnd], { cwd: w.repo }).trim()).toBe("add ok.txt");
    expect(t).toContain(
      `issue-1: story/issue-1 moved after issue-1-r2 ended (${atEnd.slice(0, 7)} -> ${head.slice(0, 7)}): its evidence is for ${atEnd.slice(0, 7)}, the later commits are checked and reviewed as a new change`,
    );
    const entries = w.entries();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const data = (e: { data: unknown }) => e.data as Record<string, any>;
    const code = entries.find((e) => e.kind === "evidence" && data(e).goal === "code")!;
    const tree = (sha: string) => git(["rev-parse", `${sha}^{tree}`], { cwd: w!.repo }).trim();
    expect(data(code).product.tree).toBe(tree(atEnd));
    // the branch at the later commit is observed after the evidence: the code changed since the run's end
    const later = entries.find((e) => e.kind === "observed" && data(e).sensor === "branch" && data(e).value.tree === tree(head))!;
    expect(later.seq).toBeGreaterThan(code.seq);
  }, 60_000);
});
