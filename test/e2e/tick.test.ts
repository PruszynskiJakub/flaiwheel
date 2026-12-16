/**
 * The runtime end to end through the CLI only, as subprocesses, with the scripted harness against a real home
 * (SPEC §10, §12, GOLDENS.md). Exact transcripts are the goldens' job; here: the lines that show each rule (ids
 * named as the goldens name them), the same kinds in the same order as the goldens, and the facts each scenario
 * asserts: where each run worked (worktree or copy), what it delivered to `$FLAIWHEEL_OUT`, which executor ran.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Entry } from "../../src/schema/index.ts";
import { git } from "../../src/util/git.ts";
import { CLI, CliWorld, CODE_RUN, entryLines, HAPPY, SPEC_RUN } from "../helpers/cli-world.ts";
import { editedCopy, REPO } from "../helpers/load.ts";

let w: CliWorld | undefined;
afterEach(() => {
  w?.cleanup();
  w = undefined;
});

/** GOLDENS 1, issue-1:1 … issue-1:36, kinds only. */
const GOLDEN_1_KINDS = [
  "observed", "issue.started", "observed", "run.planned", "run.started", "run.ended", "evidence", "waiting",
  "decided",
  "run.planned", "run.started", "evidence", "run.ended", "observed", "evidence", "run.planned",
  "run.started", "run.ended", "evidence", "run.planned",
  "run.started", "run.ended", "evidence", "action.requested", "action.finished", "observed", "action.requested", "action.finished", "waiting",
  "decided",
  "action.requested", "action.finished", "observed", "waiting",
  "observed", "observed", "issue.closed",
];

type Started = Extract<Entry, { kind: "run.started" }>["data"];
type Ended = Extract<Entry, { kind: "run.ended" }>["data"];
const started = (cw: CliWorld): Started[] => cw.entries().flatMap((e) => (e.kind === "run.started" ? [e.data] : []));
const ended = (cw: CliWorld): Ended[] => cw.entries().flatMap((e) => (e.kind === "run.ended" ? [e.data] : []));
const sha256 = (path: string) => new Bun.CryptoHasher("sha256").update(readFileSync(path)).digest("hex");

/** The tick's lines with a scripted `$ flaiwheel brief` reply left out (GOLDENS writes `…`). */
function withoutBrief(lines: string[]): string[] {
  const out: string[] = [];
  let inBrief = false;
  for (const l of lines) {
    if (l === "  | $ flaiwheel brief") {
      out.push(l, "  |   …");
      inBrief = true;
    } else if (inBrief && l.startsWith("  |   ")) continue;
    else {
      inBrief = false;
      out.push(l);
    }
  }
  return out;
}

describe("golden 1: story-happy", () => {
  test("issue to merged PR: the worktree for code, copies for the rest, delivered files in $FLAIWHEEL_OUT", () => {
    w = new CliWorld({ agents: HAPPY });
    const cw = w;
    const tick = () => cw.named(withoutBrief(cw.tick()));

    expect(tick()).toEqual([
      "issue-1:1 world observed issue #1 (labels flaiwheel, policy:story, assignee you)",
      'issue-1:2 runtime issue.started story "Add ok file" (issue #1, 12 goals pinned)',
      "issue-1:3 world observed base main C0",
      "issue-1:4 runtime run.planned issue-1-r1 spec: due, never produced",
      "issue-1:5 runtime run.started issue-1-r1 spec by writer (scripted, copy at T0)",
      "  | write $FLAIWHEEL_OUT/spec.md (69 bytes)",
      "  | $ flaiwheel end ok",
      "  |   ended ok (issue-1:6)",
      "  | [agent issue-1-r1 exited 0]",
      "issue-1:6 agent:issue-1-r1 run.ended ok",
      "issue-1:7 runtime evidence spec ok · text H1 (issue-1-r1)",
      "issue-1:8 runtime waiting spec-approved for owner · spec H1",
    ]);
    expect(tick()).toEqual(["nothing to do"]);
    expect(cw.named(cw.ok(["approve", "issue-1", "spec-approved"]))).toEqual(["approved spec-approved · spec H1 (issue-1:9)"]);

    expect(tick()).toEqual([
      "issue-1:10 runtime run.planned issue-1-r2 code: due, never produced",
      "issue-1:11 runtime run.started issue-1-r2 code by coder (scripted, worktree at T0)",
      "  | $ flaiwheel brief",
      "  |   …",
      "  | write ok.txt (3 bytes)",
      '  | commit "add ok.txt"',
      "  | $ flaiwheel check tests",
      "  |   tests passed at T1 (log: <tmp>/state/logs/issue-1-r2-tests-1.log)",
      "  | $ flaiwheel end ok",
      "  |   ended ok (issue-1:13)",
      "  | [agent issue-1-r2 exited 0]",
      "issue-1:12 runtime evidence tests ok · tree T1 (asked by issue-1-r2)",
      "issue-1:13 agent:issue-1-r2 run.ended ok",
      "issue-1:14 world observed branch story/issue-1 · D1 T1",
      "issue-1:15 runtime evidence code ok · D1 T1 (issue-1-r2)",
      "issue-1:16 runtime run.planned issue-1-r3 review: due, never produced",
    ]);
    expect(tick()).toEqual([
      "issue-1:17 runtime run.started issue-1-r3 review by reviewer (scripted, copy at T1)",
      "  | write $FLAIWHEEL_OUT/findings.json (28 bytes)",
      "  | $ flaiwheel end ok",
      "  |   ended ok (issue-1:18)",
      "  | [agent issue-1-r3 exited 0]",
      "issue-1:18 agent:issue-1-r3 run.ended ok",
      "issue-1:19 runtime evidence review ok · diff D1, 0 open findings (issue-1-r3)",
      "issue-1:20 runtime run.planned issue-1-r4 description: due, never produced",
    ]);
    expect(tick()).toEqual([
      "issue-1:21 runtime run.started issue-1-r4 description by writer (scripted, copy at T1)",
      "  | write $FLAIWHEEL_OUT/pr.md (44 bytes)",
      "  | $ flaiwheel end ok",
      "  |   ended ok (issue-1:22)",
      "  | [agent issue-1-r4 exited 0]",
      "issue-1:22 agent:issue-1-r4 run.ended ok",
      "issue-1:23 runtime evidence description ok · text H2 (issue-1-r4)",
      "issue-1:24 runtime action.requested open-pr issue-1/pr/1",
      "issue-1:25 runtime action.finished open-pr issue-1/pr/1 ok · PR #1 (draft) at T1",
      "issue-1:26 world observed pr-comments #1 · 0 open",
      "issue-1:27 runtime action.requested update-branch issue-1/up-to-date/1",
      "issue-1:28 runtime action.finished update-branch issue-1/up-to-date/1 ok · already contains C0",
      "issue-1:29 runtime waiting ready-approved for owner · diff D1",
    ]);
    expect(cw.waitingMd()).toContain("ready-approved");
    expect(cw.waitingMd()).toContain("-> flaiwheel approve issue-1 ready-approved");

    expect(cw.named(cw.ok(["status", "issue-1"]))).toEqual([
      'story issue-1  "Add ok file"',
      "",
      "  spec            ✓ writer issue-1-r1 · text H1",
      "  spec-approved   ✓ owner · spec H1",
      "  code            ✓ coder issue-1-r2 · D1 T1",
      "  tests           ✓ tests at T1",
      "  review          ✓ reviewer issue-1-r3 · D1 · 0 open findings",
      "  description     ✓ writer issue-1-r4 · text H2",
      "  pr              ✓ PR #1 (draft) at T1",
      "  up-to-date      ✓ contains main C0",
      "  comments        ✓ 0 open",
      "  ready-approved  ⏸ waiting for you · diff D1 -> flaiwheel approve issue-1 ready-approved",
      "  ready           ○ requires ready-approved",
      "  merged          ○ requires ready",
    ]);

    expect(cw.named(cw.ok(["approve", "issue-1", "ready-approved"]))).toEqual(["approved ready-approved · diff D1 (issue-1:30)"]);
    expect(tick()).toEqual([
      "issue-1:31 runtime action.requested mark-ready issue-1/ready/1",
      "issue-1:32 runtime action.finished mark-ready issue-1/ready/1 ok · PR #1 ready",
      "issue-1:33 world observed pr-merged #1 · open",
      "issue-1:34 runtime waiting merged for world · PR #1",
    ]);
    expect(cw.ok(["world", "merge", "1"])).toEqual(["merged PR #1, closed issue #1"]);
    expect(tick()).toEqual([
      "issue-1:35 world observed issue #1 (left the list)",
      "issue-1:36 world observed pr-merged #1 · merged",
      "issue-1:37 runtime issue.closed merged",
    ]);
    expect(tick()).toEqual(["nothing to do"]);

    expect(cw.kinds()).toEqual(GOLDEN_1_KINDS);
    const journal = cw.ok(["journal", "issue-1"]);
    expect(journal).toHaveLength(37);
    expect(journal[5]).toBe("issue-1:6 agent:issue-1-r1 run.ended ok");
    expect(cw.ok(["status"])).toEqual(["issue-1  story  closed merged"]);

    // one forge PR, merged, its body pr.md then the footer; waiting.md empty at the end
    expect(cw.forge().list().map((p) => [p.number, p.state, p.draft])).toEqual([[1, "merged", false]]);
    const prMd = readFileSync(join(cw.state, "runs", "issue-1-r4", "out", "pr.md"), "utf8");
    expect(cw.forge().get(1).body).toBe(`${prMd}\n---\n\nCloses #1.\n\nOpened by flaiwheel for issue-1.\n`);
    expect(cw.waitingMd()).toBe("");

    // four runs: their goal, executor, harness, model and workspace
    const runs = started(cw);
    expect(runs.map((r) => [r.run, r.goal, r.executor, r.harness, r.model, r.workspace])).toEqual([
      ["issue-1-r1", "spec", "writer", "scripted", null, "copy"],
      ["issue-1-r2", "code", "coder", "scripted", null, "worktree"],
      ["issue-1-r3", "review", "reviewer", "scripted", null, "copy"],
      ["issue-1-r4", "description", "writer", "scripted", null, "copy"],
    ]);
    expect(runs.map((r) => r.cwd)).toEqual([
      join(cw.state, "copies", "issue-1-r1"),
      join(cw.state, "worktrees", "issue-1"),
      join(cw.state, "copies", "issue-1-r3"),
      join(cw.state, "copies", "issue-1-r4"),
    ]);
    // no copy is left after its run; the worktree and story/issue-1 are removed once the issue closed merged (SPEC §13)
    expect(existsSync(join(cw.state, "copies")) ? readdirSync(join(cw.state, "copies")) : []).toEqual([]);
    expect(existsSync(join(cw.state, "worktrees", "issue-1"))).toBe(false);

    // each delivered file is kept where its run wrote it, and run.ended carries its sha256; code's has no files
    const out = (run: string, f: string) => join(cw.state, "runs", run, "out", f);
    expect(ended(cw).map((e) => e.files)).toEqual([
      { "spec.md": sha256(out("issue-1-r1", "spec.md")) },
      undefined,
      { "findings.json": sha256(out("issue-1-r3", "findings.json")) },
      { "pr.md": sha256(out("issue-1-r4", "pr.md")) },
    ]);
    // nothing delivered is in the worktree, the branch or the PR's diff
    expect(git(["diff", "--name-only", "origin/main", "origin/story/issue-1"], { cwd: cw.repo }).trim()).toBe("ok.txt");
    for (const f of ["spec.md", "findings.json", "pr.md"]) expect(existsSync(join(cw.state, "worktrees", "issue-1", f))).toBe(false);
  }, 90_000);
});

describe("workspaces (SPEC §10.1)", () => {
  test("a copy run sees the head commit only, with no remote, hook or alternates; its writes don't come back", () => {
    const probe = [
      { sh: "git remote | wc -l | tr -d ' '; git config core.hooksPath; test -e .git/objects/info/alternates && echo alternates || echo none" },
      { sh: "git rev-parse HEAD^{tree}; ls" },
      { write: { path: "scratch.txt", content: "mine\n" } },
    ];
    w = new CliWorld({
      agents: {
        ...HAPPY,
        code: [[...CODE_RUN.slice(1, 3), { write: { path: "dirty.txt", content: "uncommitted\n" } }, ...CODE_RUN.slice(3)]],
        review: [[...probe, { write: { path: "$FLAIWHEEL_OUT/findings.json", content: '{"raised":[],"resolved":[]}\n' } }, { cli: ["end", "ok"] }]],
      },
    });
    w.tick();
    w.ok(["approve", "issue-1", "spec-approved"]);
    w.tick();
    const t = w.named(w.tick());
    const at = t.indexOf("  | $ git remote | wc -l | tr -d ' '; git config core.hooksPath; test -e .git/objects/info/alternates && echo alternates || echo none");
    expect(t.slice(at + 1, at + 4)).toEqual(["  |   0", "  |   ", "  |   none"]);
    const ls = t.indexOf("  | $ git rev-parse HEAD^{tree}; ls");
    // at the branch head (T1), with the committed files only: not the coder's uncommitted dirty.txt
    expect(t.slice(ls + 1, ls + 4)).toEqual(["  |   T1", "  |   ok.txt", "  |   test.sh"]);
    expect(existsSync(join(w.state, "copies", "issue-1-r3"))).toBe(false);
    expect(git(["status", "--porcelain"], { cwd: join(w.state, "worktrees", "issue-1") }).trim()).toBe("?? dirty.txt");
  }, 90_000);

  test("$FLAIWHEEL_OUT is the run's own out/ folder, emptied before the run", () => {
    w = new CliWorld({ agents: { spec: [[{ sh: 'echo "$FLAIWHEEL_OUT"; ls -A "$FLAIWHEEL_OUT" | wc -l | tr -d " "' }, ...SPEC_RUN]] } });
    const out = join(w.state, "runs", "issue-1-r1", "out");
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, "spec.md"), "left over\n");
    writeFileSync(join(out, "stray.txt"), "left over\n");
    const t = w.tick();
    const at = t.findIndex((l) => l.startsWith('  | $ echo "$FLAIWHEEL_OUT"'));
    expect(t.slice(at + 1, at + 3)).toEqual([`  |   ${out}`, "  |   0"]);
    expect(readdirSync(out)).toEqual(["spec.md"]);
  }, 60_000);
});

describe("executors (SPEC §3, §10.3)", () => {
  const missing = "/nonexistent/flaiwheel-test/claude";

  test("a list falls back to the first entry whose harness is available; run.started records the by: name and what ran", () => {
    const repo = `${REPO.replace("  writer: { harness: scripted }\n", "")}  fast: { harness: claude, model: opus }\n  slow: { harness: scripted }\n  writer: [fast, slow]\n`;
    w = new CliWorld({ repo, agents: HAPPY });
    const t = w.named(entryLines(w.tick({ FLAIWHEEL_CLAUDE: missing })));
    expect(t[4]).toBe("issue-1:5 runtime run.started issue-1-r1 spec by writer (scripted, copy at T0)");
    expect(started(w).map((r) => [r.executor, r.harness, r.model])).toEqual([["writer", "scripted", null]]);
  }, 60_000);

  test("a name the home doesn't define resolves to default", () => {
    const repo = "owner: you\nchecks: { tests: sh test.sh }\nexecutors:\n  default: { harness: scripted }\n";
    w = new CliWorld({ repo, agents: HAPPY });
    w.tick();
    expect(started(w).map((r) => [r.executor, r.harness])).toEqual([["writer", "scripted"]]);
  }, 60_000);

  test("no entry available: cannot launch, nothing written, the run stays planned; it launches once one is", () => {
    const repo = REPO.replace("  writer: { harness: scripted }\n", "  writer: { harness: claude }\n");
    w = new CliWorld({ repo, agents: HAPPY });
    const t = w.tick({ FLAIWHEEL_CLAUDE: missing });
    const note = t.find((l) => l.startsWith("cannot launch "));
    expect(note).toMatch(/^cannot launch issue-1-r1: no executor can run spec \(writer: .+\)$/);
    expect(note).toContain(missing);
    expect(w.kinds()).toEqual(["observed", "issue.started", "observed", "run.planned"]);
    expect(existsSync(join(w.state, "copies", "issue-1-r1"))).toBe(false);
    // the note repeats on every tick, yet nothing new was appended
    const again = w.tick({ FLAIWHEEL_CLAUDE: missing });
    expect(again.find((l) => l.startsWith("cannot launch "))).toBe(note);
    expect(w.kinds()).toHaveLength(4);
  }, 60_000);
});

describe("crash and replay (GOLDENS 5)", () => {
  test("a run that exits without ending is a crash, retried in the same worktree; a tick dying after the push leaves one PR", () => {
    w = new CliWorld({ agents: { ...HAPPY, code: [[{ exit: 1 }], CODE_RUN] } });
    w.named(w.tick());
    w.ok(["approve", "issue-1", "spec-approved"]);
    const t = w.named(w.tick());
    expect(t).toContain("  | [agent issue-1-r2 exited 1]");
    expect(entryLines(t)).toEqual([
      "issue-1:10 runtime run.planned issue-1-r2 code: due, never produced",
      "issue-1:11 runtime run.started issue-1-r2 code by coder (scripted, worktree at T0)",
      "issue-1:12 runtime run.crashed issue-1-r2",
      "issue-1:13 runtime run.planned issue-1-r3 code: retry after crash of issue-1-r2",
    ]);
    const t2 = w.named(entryLines(w.tick()));
    expect(t2[0]).toBe("issue-1:14 runtime run.started issue-1-r3 code by coder (scripted, worktree at T0)");
    expect(t2.at(-1)).toBe("issue-1:19 runtime run.planned issue-1-r4 review: due, never produced");
    expect(w.named(entryLines(w.tick())).at(-1)).toBe("issue-1:23 runtime run.planned issue-1-r5 description: due, never produced");

    const dead = w.run(["tick"], { FLAIWHEEL_FAULT: "open-pr.after_effect" });
    expect(dead.code).toBe(137);
    expect(w.named(entryLines(dead.stdout.trimEnd().split("\n"))).at(-1)).toBe("issue-1:26 runtime evidence description ok · text H2 (issue-1-r5)");
    expect(w.kinds().slice(-2)).toEqual(["evidence", "action.requested"]);
    expect(w.entries()).toHaveLength(27);

    const t4 = w.named(entryLines(w.tick()));
    expect(t4[0]).toBe("issue-1:28 runtime action.finished open-pr issue-1/pr/1 ok · PR #1 (draft) at T1 (replayed)");
    expect(t4.at(-1)).toBe("issue-1:32 runtime waiting ready-approved for owner · diff D1");
    expect(w.tick()).toEqual(["nothing to do"]);
    expect(w.forge().list()).toHaveLength(1);
    expect(w.forge().get(1).body.startsWith(readFileSync(join(w.state, "runs", "issue-1-r5", "out", "pr.md"), "utf8"))).toBe(true);
    // the crash didn't count as rework; both code runs worked in the one worktree
    expect(w.entries().filter((e) => e.kind === "run.planned" && e.data.rework)).toHaveLength(0);
    expect(started(w).filter((r) => r.goal === "code").map((r) => r.cwd)).toEqual([join(w.state, "worktrees", "issue-1"), join(w.state, "worktrees", "issue-1")]);
  }, 90_000);

  test("a second crash in a row escalates", () => {
    w = new CliWorld({ agents: { ...HAPPY, code: [[{ exit: 3 }], [{ exit: 3 }]] } });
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

  test("a files goal whose script is used up ends ok with nothing done: end ok refuses it, the run exits without run.ended, a crash", () => {
    w = new CliWorld({ agents: {} });
    const t = w.tick();
    expect(t.some((l) => l.startsWith("  |   refused: end ok: ") && l.includes("runs/issue-1-r1/out/spec.md is missing"))).toBe(true);
    expect(entryLines(t).slice(-2)).toEqual(["issue-1:6 runtime run.crashed issue-1-r1", "issue-1:7 runtime run.planned issue-1-r2 spec: retry after crash of issue-1-r1"]);
  }, 60_000);
});

describe("time stop (GOLDENS 8)", () => {
  test("a run past the time limit is killed and stopped; the escalation approved, the goal is planned again", () => {
    // 8 s, not GOLDENS 8's 2 s: the retried run must finish inside it on a loaded CI runner (4 s did not, release 0.3.0)
    w = new CliWorld({
      policies: { "story.yaml": editedCopy("story", { limits: "{ rework: 2, time: 8s, wait: 3d }" }) },
      agents: { ...HAPPY, code: [[{ sleep: 20_000 }], CODE_RUN] },
    });
    w.tick();
    w.ok(["approve", "issue-1", "spec-approved"]);
    const t0 = Date.now();
    const t = w.tick();
    expect(Date.now() - t0).toBeLessThan(15_000);
    expect(t).toContain("  | sleep 20000 ms");
    expect(t).toContain("  | killed at the run time limit (8000 ms)");
    expect(entryLines(t).slice(-3)).toEqual([
      "issue-1:12 runtime run.stopped issue-1-r2 time",
      "issue-1:13 runtime escalated run issue-1-r2 stopped at the time limit (8 s)",
      "issue-1:14 runtime waiting escalation for owner",
    ]);
    expect(w.waitingMd()).toContain("escalation: run issue-1-r2 stopped at the time limit (8 s)");
    expect(w.waitingMd()).not.toContain("spec-approved");
    expect(w.tick()).toEqual(["nothing to do"]);
    expect(w.ok(["approve", "issue-1", "escalation"])).toEqual(["approved escalation (issue-1:15)"]);
    const t2 = w.named(entryLines(w.tick()));
    expect(t2[0]).toBe("issue-1:16 runtime run.planned issue-1-r3 code: due, never produced");
    expect(t2[1]).toBe("issue-1:17 runtime run.started issue-1-r3 code by coder (scripted, worktree at T0)");
    expect(t2.at(-1)).toBe("issue-1:22 runtime run.planned issue-1-r4 review: due, never produced");
    expect(readFileSync(join(w.state, "runs", "issue-1-r3", "inputs", "history.md"), "utf8")).toContain("issue-1-r2 code by coder: stopped at the time limit");
  }, 60_000);
});

describe("reconcile (SPEC §12 step 2)", () => {
  /**
   * A script step that marks when it is inside its `sleep`: after it printed `$ …` to the tick. Killing the tick before
   * that print breaks the pipe the print then writes to, and the script dies with it (a crash a loaded CI runner hit).
   */
  const SLEEP_MARKED = { sh: 'touch "$HOME/sleeping"; sleep 60' };

  async function killTickMidRun(world: CliWorld, run: string): Promise<number> {
    const proc = Bun.spawn([process.execPath, CLI, "tick"], { cwd: world.repo, env: world.env(), stdout: "ignore", stderr: "ignore" });
    const pidFile = `${world.state}/runs/${run}/pid`;
    const sleeping = join(world.root, "sleeping");
    for (let i = 0; i < 400 && !existsSync(sleeping); i++) await Bun.sleep(50);
    expect(existsSync(sleeping)).toBe(true);
    expect(world.kinds().at(-1)).toBe("run.started");
    proc.kill("SIGKILL");
    await proc.exited;
    return Number(readFileSync(pidFile, "utf8").trim());
  }

  test("a live run whose process is gone without run.ended (the tick died mid-run) is a crash, retried", async () => {
    w = new CliWorld({ agents: { ...HAPPY, code: [[SLEEP_MARKED], CODE_RUN] } });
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
      "issue-1:13 runtime run.planned issue-1-r3 code: retry after crash of issue-1-r2",
      expect.stringMatching(/^issue-1:14 runtime run\.started issue-1-r3 code by coder /),
    ]);
  }, 60_000);

  test("a live run past the time limit is killed and stopped by the next tick", async () => {
    w = new CliWorld({ policies: { "story.yaml": editedCopy("story", { limits: "{ rework: 2, time: 2s, wait: 3d }" }) }, agents: { ...HAPPY, code: [[SLEEP_MARKED]] } });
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

  test("a copy whose run is over is removed", async () => {
    w = new CliWorld({ agents: { spec: [[{ sh: "sleep 60" }]] } });
    const proc = Bun.spawn([process.execPath, CLI, "tick"], { cwd: w.repo, env: w.env(), stdout: "ignore", stderr: "ignore" });
    const pidFile = `${w.state}/runs/issue-1-r1/pid`;
    for (let i = 0; i < 200 && !existsSync(pidFile); i++) await Bun.sleep(50);
    await Bun.sleep(300);
    proc.kill("SIGKILL");
    await proc.exited;
    const pid = Number(readFileSync(pidFile, "utf8").trim());
    expect(existsSync(join(w.state, "copies", "issue-1-r1"))).toBe(true);
    process.kill(-pid, "SIGKILL");
    await Bun.sleep(200);
    const t = entryLines(w.tick());
    expect(t[0]).toBe("issue-1:6 runtime run.crashed issue-1-r1");
    expect(existsSync(join(w.state, "copies", "issue-1-r1"))).toBe(false);
  }, 60_000);

  test("a malformed issue is skipped and listed in waiting.md; it never stops the tick", () => {
    w = new CliWorld({ issues: {} });
    mkdirSync(`${w.repo}/issues`, { recursive: true });
    writeFileSync(`${w.repo}/issues/7.json`, "{ not json");
    expect(w.tick()).toEqual(["nothing to do"]);
    expect(w.waitingMd()).toContain("issue #7");
    expect(w.waitingMd()).toContain("not JSON");
  });

  test("a coder's commit after `end ok` is not its work: its evidence is for the head at its end, the later commit is a new change", () => {
    const code = [...CODE_RUN, { write: { path: "late.txt", content: "late\n" } }, { commit: "late" }];
    w = new CliWorld({ agents: { ...HAPPY, code: [code] } });
    w.tick();
    w.ok(["approve", "issue-1", "spec-approved"]);
    const r = w.run(["tick"]);
    expect(r.code).toBe(0);
    const atEnd = readFileSync(`${w.state}/runs/issue-1-r2/head-at-end`, "utf8").trim();
    const head = git(["rev-parse", "story/issue-1"], { cwd: w.repo }).trim();
    expect(atEnd).not.toBe(head);
    expect(git(["log", "-1", "--format=%s", atEnd], { cwd: w.repo }).trim()).toBe("add ok.txt");
    // not a journal entry: it goes to stderr (SPEC §11)
    expect(r.stderr.split("\n")).toContain(
      `issue-1: story/issue-1 moved after issue-1-r2 ended (${atEnd.slice(0, 7)} -> ${head.slice(0, 7)}): its evidence is for ${atEnd.slice(0, 7)}, the later commits are checked and reviewed as a new change`,
    );
    const entries = w.entries();
    const tree = (sha: string) => git(["rev-parse", `${sha}^{tree}`], { cwd: w!.repo }).trim();
    const code1 = entries.find((e) => e.kind === "evidence" && e.data.goal === "code");
    expect(code1?.kind === "evidence" && code1.data.version.tree).toBe(tree(atEnd));
    // the branch at the later commit is observed after the evidence: the code changed since the run's end
    const later = entries.find((e) => e.kind === "observed" && e.data.name === "branch" && JSON.stringify(e.data.value).includes(tree(head)));
    expect(later!.seq).toBeGreaterThan(code1!.seq);
  }, 60_000);
});
