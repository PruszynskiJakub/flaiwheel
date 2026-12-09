import { afterEach, describe, expect, test, setDefaultTimeout } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { checkEnv, checkEvidence, LOG_CAP, runCheck } from "../../src/vocab/check.io.ts";
import { git } from "../../src/util/git.ts";
import { makeDoorWorld as makeWorld, type DoorWorld as World } from "../helpers/git-repo.ts";
import { SPAWNING } from "../helpers/spawning.ts";

setDefaultTimeout(SPAWNING);

let w: World;
afterEach(() => w.cleanup());

const req = (tree: string, over: Partial<Parameters<typeof runCheck>[1]> = {}) => ({
  check: "tests",
  goal: "tests",
  on: ["code"],
  tree,
  logOwner: "issue-1",
  ...over,
});

/** As when a run calls `flaiwheel check tests`: its run id, the state and its out folder are in the caller's env. */
function withRunEnv<T>(body: () => T): T {
  const keys = ["FLAIWHEEL_RUN", "FLAIWHEEL_STATE", "FLAIWHEEL_OUT"] as const;
  const saved = keys.map((k) => process.env[k]);
  process.env.FLAIWHEEL_RUN = "issue-1-r2";
  process.env.FLAIWHEEL_STATE = w.state;
  process.env.FLAIWHEEL_OUT = w.ctx.paths.run("issue-1-r2").out;
  try {
    return body();
  } finally {
    keys.forEach((k, i) => {
      if (saved[i] === undefined) delete process.env[k];
      else process.env[k] = saved[i];
    });
  }
}

describe("checks (SPEC §9)", () => {
  test("passes in a fresh checkout of the tree; versions keyed by the on: target; the checkout is removed", () => {
    w = makeWorld();
    const tree = w.build({ "ok.txt": "ok\n" });
    const out = runCheck(w.ctx, req(tree));
    expect(out.ok).toBe(true);
    expect(out.versions).toEqual({ code: tree });
    expect(out.detail).toMatchObject({ summary: `tests passed at ${tree}`, exit: 0 });
    expect(out.detail.log).toBe(join(w.state, "logs", "issue-1-tests-1.log"));
    expect(existsSync(w.ctx.paths.checkout("issue-1", tree))).toBe(false);
    expect(readdirSync(join(w.state, "checkouts"))).toEqual([]);
    expect(git(["worktree", "list", "--porcelain"], { cwd: w.repo })).not.toContain(join(w.state, "checkouts"));
    // the next log gets the next number
    expect(runCheck(w.ctx, req(tree)).detail.log).toBe(join(w.state, "logs", "issue-1-tests-2.log"));
    const ev = checkEvidence("tests", out);
    expect(ev).toEqual({ kind: "evidence", data: { goal: "tests", ok: true, versions: { code: tree }, version: {}, detail: out.detail } });
    // asked for by a run: the run goes on the envelope, never in the data (a check's evidence names no run)
    expect(checkEvidence("tests", out, "issue-1-r2")).toEqual({ ...ev, run: "issue-1-r2" });
    w.ctx.journal.append("runtime", ev);
  });

  test("fails with the exit code and the tail of the output", () => {
    w = makeWorld({ checks: { tests: "echo checking; seq 1 30; echo boom >&2; exit 3" } });
    const tree = w.build({ "ok.txt": "ok\n" });
    const out = runCheck(w.ctx, req(tree));
    expect(out.ok).toBe(false);
    expect(out.detail.exit).toBe(3);
    expect(out.detail.summary).toBe("tests failed (exit 3)");
    expect(out.detail.tail.split("\n")).toHaveLength(20);
    expect(out.detail.tail.endsWith("30\nboom")).toBe(true);
    expect(readFileSync(out.detail.log, "utf8")).toStartWith("checking\n1\n");
  });

  test("checks the exact tree, not the agent's worktree: uncommitted files are ignored and named", () => {
    w = makeWorld();
    const tree = w.build({ "ok.txt": "ok\n" });
    const wt = w.worktree();
    writeFileSync(join(wt, "ok.txt"), "ko\n");
    writeFileSync(join(wt, "scratch.txt"), "scratch\n");
    const out = runCheck(w.ctx, req(tree, { logOwner: "issue-1-r2", uncommittedIn: wt }));
    expect(out.ok).toBe(true);
    expect(out.uncommitted).toEqual(["ok.txt", "scratch.txt"]);
    expect(out.detail.log).toBe(join(w.state, "logs", "issue-1-r2-tests-1.log"));
    // an older tree on the branch is checked as it was
    const t0 = git(["rev-parse", "main^{tree}"], { cwd: w.repo });
    const old = runCheck(w.ctx, req(t0));
    expect(old.ok).toBe(false);
    expect(old.versions).toEqual({ code: t0 });
  });

  test("checks out the commit at the branch head; an older tree, the newest commit with it", () => {
    w = makeWorld({ checks: { tests: "git rev-parse HEAD" } });
    const t1 = w.build({ "ok.txt": "ok\n" }, "one");
    const c1 = w.branchHead();
    w.build({ "ok.txt": "ko\n" }, "two");
    w.build({ "ok.txt": "ok\n" }, "three"); // back to t1, as a new commit
    const head = w.branchHead();
    expect(w.branchTree()).toBe(t1);
    expect(head).not.toBe(c1);
    expect(readFileSync(runCheck(w.ctx, req(t1)).detail.log, "utf8")).toBe(`${head}\n`);
    const t0 = git(["rev-parse", "main^{tree}"], { cwd: w.repo });
    const c0 = git(["rev-parse", "main"], { cwd: w.repo });
    expect(readFileSync(runCheck(w.ctx, req(t0)).detail.log, "utf8")).toBe(`${c0}\n`);
  });

  test("no hook of the home runs for the checkout: neither .git/hooks nor a core.hooksPath of its config", () => {
    w = makeWorld();
    const tree = w.build({ "ok.txt": "ok\n" });
    const marker = join(w.root, "hook-ran");
    const hook = `#!/bin/sh\necho "$0" >> ${JSON.stringify(marker)}\n`;
    const hooks = join(w.repo, ".git", "hooks");
    mkdirSync(hooks, { recursive: true });
    writeFileSync(join(hooks, "post-checkout"), hook, { mode: 0o755 });
    // the hook is live: a plain worktree add of the home runs it
    git(["worktree", "add", "-q", "--detach", join(w.root, "probe"), "HEAD"], { cwd: w.repo });
    expect(existsSync(marker)).toBe(true);
    rmSync(marker);
    expect(runCheck(w.ctx, req(tree)).ok).toBe(true);
    expect(existsSync(marker)).toBe(false);
    const own = join(w.root, "own-hooks");
    mkdirSync(own);
    writeFileSync(join(own, "post-checkout"), hook, { mode: 0o755 });
    git(["config", "core.hooksPath", own], { cwd: w.repo });
    expect(runCheck(w.ctx, req(tree)).ok).toBe(true);
    expect(existsSync(marker)).toBe(false);
  });

  test("a tree with no commit on the branch fails without running", () => {
    w = makeWorld();
    w.build({ "ok.txt": "ok\n" });
    const out = runCheck(w.ctx, req("0".repeat(40)));
    expect(out.ok).toBe(false);
    expect(out.detail.summary).toBe(`tests: no commit with tree ${"0".repeat(40)}`);
  });

  test("times out: killed, failed, said in the log", () => {
    w = makeWorld({ checks: { tests: "echo start; sleep 5; echo never" } });
    const tree = w.build({ "ok.txt": "ok\n" });
    const t = Date.now();
    const out = runCheck(w.ctx, req(tree, { timeoutMs: 300 }));
    expect(Date.now() - t).toBeLessThan(4000);
    expect(out.ok).toBe(false);
    expect(out.detail).toMatchObject({ exit: null, timedOut: true, summary: "tests timed out after 300 ms" });
    expect(readFileSync(out.detail.log, "utf8")).toContain("start\n");
    expect(readFileSync(out.detail.log, "utf8")).toContain("[timed out after 300 ms]");
    expect(readFileSync(out.detail.log, "utf8")).not.toContain("never");
    expect(existsSync(w.ctx.paths.checkout("issue-1", tree))).toBe(false);
  });

  test("the timeout kills the whole process group: a subshell grandchild never writes after it", async () => {
    w = makeWorld({ checks: { tests: "echo start; (sleep 1; echo late-subshell); echo after" } });
    const tree = w.build({ "ok.txt": "ok\n" });
    const out = runCheck(w.ctx, req(tree, { timeoutMs: 300 }));
    expect(out.detail.timedOut).toBe(true);
    const at = readFileSync(out.detail.log, "utf8");
    await Bun.sleep(1500);
    const later = readFileSync(out.detail.log, "utf8");
    expect(later).toBe(at);
    expect(later).not.toContain("late-subshell");
    expect(later.trimEnd().endsWith("[timed out after 300 ms]")).toBe(true);
  });

  test("a background job a check leaves behind is killed when the check ends", async () => {
    w = makeWorld({ checks: { tests: "(sleep 1; echo late-background) & echo done" } });
    const tree = w.build({ "ok.txt": "ok\n" });
    const out = runCheck(w.ctx, req(tree));
    expect(out.ok).toBe(true);
    await Bun.sleep(1500);
    expect(readFileSync(out.detail.log, "utf8")).toBe("done\n");
  });

  test("a check's code is nobody: no run, no state, no out folder, the check marker (§10.4)", () => {
    const probe = 'echo "run=${FLAIWHEEL_RUN-unset} state=${FLAIWHEEL_STATE-unset} out=${FLAIWHEEL_OUT-unset} check=${FLAIWHEEL_CHECK-unset}"';
    w = makeWorld({ checks: { tests: probe } });
    const tree = w.build({ "ok.txt": "ok\n" });
    const log = withRunEnv(() => readFileSync(runCheck(w.ctx, req(tree, { logOwner: "issue-1-r2" })).detail.log, "utf8"));
    expect(log).toBe("run=unset state=unset out=unset check=tests\n");
    expect(w.ctx.journal.entries.map((e) => e.kind)).toEqual(["observed", "issue.started"]);
    const env = {
      PATH: "/bin",
      HOME: "/home/you",
      FLAIWHEEL_STATE: "/s",
      FLAIWHEEL_RUN: "issue-1-r1",
      FLAIWHEEL_ISSUE: "issue-1",
      FLAIWHEEL_OUT: "/s/runs/issue-1-r1/out",
      FLAIWHEEL_BRIEF: "/s/runs/issue-1-r1/brief.md",
      FLAIWHEEL_REPO: "/repo",
      FLAIWHEEL_NOW: "2026-12-04T10:00:00.000Z",
    };
    expect(checkEnv("lint", env)).toEqual({ PATH: "/bin", HOME: "/home/you", FLAIWHEEL_NOW: "2026-12-04T10:00:00.000Z", FLAIWHEEL_CHECK: "lint" });
    // with its tmp folder: TMPDIR, TMP and TEMP over the caller's, the rest the same
    expect(checkEnv("lint", { ...env, TMPDIR: "/var/folders/x" }, "/c/tmp")).toEqual({
      PATH: "/bin",
      HOME: "/home/you",
      FLAIWHEEL_NOW: "2026-12-04T10:00:00.000Z",
      FLAIWHEEL_CHECK: "lint",
      TMPDIR: "/c/tmp",
      TMP: "/c/tmp",
      TEMP: "/c/tmp",
    });
  });

  test("a check has its own TMPDIR inside its checkout container, removed with it", () => {
    w = makeWorld({ checks: { tests: 'echo "$TMPDIR $TMP $TEMP"; touch "$TMPDIR/x"' } });
    const tree = w.build({ "ok.txt": "ok\n" });
    const container = w.ctx.paths.checkout("issue-1", tree.slice(0, 7));
    const out = runCheck(w.ctx, req(tree));
    expect(out.ok).toBe(true);
    const [tmp, tmp2, tmp3] = readFileSync(out.detail.log, "utf8").trim().split(" ");
    expect(tmp!.startsWith(`${container}/`)).toBe(true);
    expect([tmp2, tmp3]).toEqual([tmp, tmp]);
    expect(existsSync(tmp!)).toBe(false);
    expect(existsSync(container)).toBe(false);
  });

  test("the CLI refuses a check's code every command (§10.4)", () => {
    const cli = resolve(import.meta.dir, "../../src/cli.ts");
    const probe = [
      `${JSON.stringify(process.execPath)} ${JSON.stringify(cli)} approve issue-1 escalation 2>&1; echo "approve exit $?"`,
      `${JSON.stringify(process.execPath)} ${JSON.stringify(cli)} status 2>&1; echo "status exit $?"`,
    ].join("; ");
    w = makeWorld({ checks: { tests: probe } });
    const tree = w.build({ "ok.txt": "ok\n" });
    const log = withRunEnv(() => readFileSync(runCheck(w.ctx, req(tree, { logOwner: "issue-1-r2" })).detail.log, "utf8"));
    expect(log).toContain("refused: approve is not allowed from a check\napprove exit 3\n");
    expect(log).toContain("refused: status is not allowed from a check\nstatus exit 3\n");
  });

  test("two checks of one tree at once keep their own checkouts and logs", () => {
    const worker = resolve(import.meta.dir, "../helpers/check-worker.ts");
    w = makeWorld();
    // the outer check runs a second check of the same tree in another process, then reads its own checkout
    const outer = `${JSON.stringify(process.execPath)} ${JSON.stringify(worker)} "$REPO" "$STATEDIR" tests "$TREE" && cat ok.txt`;
    w = (w.cleanup(), makeWorld({ checks: { tests: "sh test.sh", outer } }));
    const tree = w.build({ "ok.txt": "ok\n" });
    const saved = { ...process.env };
    process.env.REPO = w.repo;
    process.env.STATEDIR = w.state;
    process.env.TREE = tree;
    try {
      const out = runCheck(w.ctx, req(tree, { check: "outer", goal: "outer" }));
      expect(readFileSync(out.detail.log, "utf8")).toBe(`tests passed at ${tree}\nok\n`);
      expect(out.ok).toBe(true);
    } finally {
      for (const k of ["REPO", "STATEDIR", "TREE"]) if (saved[k] === undefined) delete process.env[k];
    }
    expect(readdirSync(join(w.state, "logs")).sort()).toEqual(["issue-1-outer-1.log", "issue-1-tests-1.log"]);
    expect(readdirSync(join(w.state, "checkouts"))).toEqual([]);
    expect(git(["worktree", "list", "--porcelain"], { cwd: w.repo })).not.toContain(join(w.state, "checkouts"));
  });

  test("the log is capped at 64 KB, keeping the tail", () => {
    w = makeWorld({ checks: { tests: "seq 1 40000; exit 1" } });
    const tree = w.build({ "ok.txt": "ok\n" });
    const out = runCheck(w.ctx, req(tree));
    expect(statSync(out.detail.log).size).toBeLessThanOrEqual(LOG_CAP);
    const log = readFileSync(out.detail.log, "utf8");
    expect(log).toStartWith("[log truncated: first ");
    expect(log.endsWith("40000\n")).toBe(true);
  });
});

describe("setup before a check (ruling R19)", () => {
  /** The world's ctx with repo.yaml's `setup:`. */
  const withSetup = (setup: string) => ({ ...w.ctx, config: { ...w.ctx.config, setup } });
  const files = { "ok.txt": "ok\n", ".gitignore": "deps/\n" };

  test("runs in the check's checkout just before the command, with the check's env, into the one log", () => {
    w = makeWorld({ checks: { tests: "test -f deps/ready && echo checked" } });
    const tree = w.build(files);
    const out = runCheck(withSetup('echo "setup as $FLAIWHEEL_CHECK"; mkdir -p deps && touch deps/ready'), req(tree));
    expect(out.ok).toBe(true);
    expect(out.detail).not.toHaveProperty("setup");
    expect(readFileSync(out.detail.log, "utf8")).toBe("setup as tests\nchecked\n");
  });

  test("setup sees the check's TMPDIR, the one the check gets", () => {
    w = makeWorld({ checks: { tests: 'echo "$TMPDIR"' } });
    const tree = w.build({ "ok.txt": "ok\n" });
    const out = runCheck(withSetup('echo "$TMPDIR"; test -d "$TMPDIR"'), req(tree));
    expect(out.ok).toBe(true);
    const [a, b] = readFileSync(out.detail.log, "utf8").trim().split("\n");
    expect(a).toBe(b!);
    expect(a!.startsWith(`${w.ctx.paths.checkout("issue-1", tree.slice(0, 7))}/`)).toBe(true);
  });

  test("a failing setup fails the check without running it: setup: false, the log ends with why", () => {
    w = makeWorld({ checks: { tests: "echo ran" } });
    const tree = w.build(files);
    const out = runCheck(withSetup("echo installing; exit 4"), req(tree));
    expect(out.ok).toBe(false);
    expect(out.detail).toMatchObject({ setup: false, exit: null, summary: "setup failed (exit 4); tests not run" });
    const log = readFileSync(out.detail.log, "utf8");
    expect(log).toBe("installing\nsetup failed (exit 4); tests not run\n");
    expect(checkEvidence("tests", out).data).toMatchObject({ ok: false, detail: { setup: false } });
    expect(existsSync(w.ctx.paths.checkout("issue-1", tree))).toBe(false);
  });

  test("setup has its own time limit; a timeout is a failure; the command's limit is its own", () => {
    w = makeWorld({ checks: { tests: "echo ran" } });
    const tree = w.build(files);
    const t = Date.now();
    const out = runCheck(withSetup("echo start; sleep 5"), req(tree, { setupTimeoutMs: 300 }));
    expect(Date.now() - t).toBeLessThan(4000);
    expect(out.ok).toBe(false);
    expect(out.detail.setup).toBe(false);
    expect(readFileSync(out.detail.log, "utf8")).toBe("start\nsetup timed out after 300 ms\nsetup failed (timed out after 300 ms); tests not run\n");
    // a setup longer than the command's own limit: the command still gets its whole limit
    const slow = runCheck(withSetup("sleep 0.6"), req(tree, { timeoutMs: 400 }));
    expect(slow.ok).toBe(true);
  });

  test("a setup that leaves the tree changed fails; ignored files are fine", () => {
    w = makeWorld({ checks: { tests: "echo ran" } });
    const tree = w.build(files);
    const out = runCheck(withSetup("mkdir -p deps && touch deps/x; echo more >> ok.txt; echo n > new.txt"), req(tree));
    expect(out.ok).toBe(false);
    const log = readFileSync(out.detail.log, "utf8");
    expect(log).toContain("setup left 2 changed paths: ");
    expect(log).toContain("ok.txt");
    expect(log).toContain("new.txt");
    expect(log).not.toContain("deps/x");
    expect(log).not.toContain("ran\n");
    expect(log.endsWith("setup failed (left 2 changed paths); tests not run\n")).toBe(true);
  });

  test("N checks of a failing setup give N failed checks", () => {
    w = makeWorld({ checks: { tests: "echo ran", lint: "echo ran" } });
    const tree = w.build(files);
    const ctx = withSetup("exit 1");
    const outs = ["tests", "lint"].map((check) => runCheck(ctx, req(tree, { check, goal: check })));
    expect(outs.map((o) => [o.ok, o.detail.setup])).toEqual([[false, false], [false, false]]);
  });
});
