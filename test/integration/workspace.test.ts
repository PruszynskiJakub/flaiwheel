/**
 * Workspaces (SPEC §10.1, §15): a copy is a fresh repository with its own refs, no remote, no alternates, no hooks,
 * no reflog and no ref of the owner's clone; it is writable and removed after. The issue's worktree is on
 * `story/<issue>`. The run's shim names the home; the run's env doesn't.
 */
import { afterEach, describe, expect, test, setDefaultTimeout } from "bun:test";
import { existsSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runEnv, writeShim } from "../../src/runtime/launch.ts";
import { openRuntime } from "../../src/runtime/repo.ts";
import { dropCopy, ensureIssueWorktree, makeCopy, setupTree } from "../../src/runtime/workspace.ts";
import { git, gitRaw, revParse, treeOf } from "../../src/util/git.ts";
import { makeWorld, type World } from "../helpers/world.ts";
import { SPAWNING } from "../helpers/spawning.ts";

setDefaultTimeout(SPAWNING);

let w: World;
afterEach(() => w.cleanup());

const BASE = "refs/remotes/origin/main";
const RUN = "issue-1-r1";

/** Everything §10.1 says a copy is not. */
function expectSealed(dir: string): void {
  expect(git(["remote"], { cwd: dir })).toBe("");
  expect(existsSync(join(dir, ".git", "objects", "info", "alternates"))).toBe(false);
  expect(gitRaw(["config", "--get", "core.hooksPath"], { cwd: dir }).stdout).toBe("\n");
  expect(existsSync(join(dir, ".git", "logs"))).toBe(false);
  expect(git(["reflog", "--all"], { cwd: dir })).toBe("");
  const refs = git(["for-each-ref", "--format=%(refname)"], { cwd: dir }).split("\n").filter(Boolean);
  expect(refs.length).toBeGreaterThan(0);
  for (const r of refs) expect(r.startsWith("refs/flaiwheel/")).toBe(true);
  expect(gitRaw(["symbolic-ref", "-q", "HEAD"], { cwd: dir }).code).not.toBe(0); // detached
}

describe("copy (SPEC §10.1)", () => {
  test("at the base before the issue has a branch: sealed, writable, removed after", () => {
    w = makeWorld();
    const { cwd, tree, commit } = makeCopy(w.ctx, RUN, BASE);
    expect(cwd).toBe(w.ctx.paths.copy(RUN));
    expect(commit).toBe(revParse(w.repo, BASE));
    expect(tree).toBe(treeOf(w.repo, BASE));
    expect(treeOf(cwd, "HEAD")).toBe(tree);
    expectSealed(cwd);
    expect(git(["for-each-ref", "--format=%(refname)"], { cwd })).toBe("refs/flaiwheel/head");
    expect(readFileSync(join(cwd, "test.sh"), "utf8")).toBe("grep -qx ok ok.txt\n");
    writeFileSync(join(cwd, "scratch.txt"), "x");
    writeFileSync(join(cwd, "test.sh"), "changed");
    expect(statSync(join(cwd, "scratch.txt")).isFile()).toBe(true);
    dropCopy(w.ctx, RUN);
    expect(existsSync(cwd)).toBe(false);
    // nothing came back to the home's clone
    expect(readFileSync(join(w.repo, "test.sh"), "utf8")).toBe("grep -qx ok ok.txt\n");
    expect(existsSync(join(w.repo, "scratch.txt"))).toBe(false);
  });

  test("at the branch head once the issue has one, with the base fetched too; uncommitted files stay out", () => {
    w = makeWorld();
    const tree = w.build({ "ok.txt": "ok\n" }, "add ok.txt");
    writeFileSync(join(w.worktree(), "notes.md"), "uncommitted\n");
    const { cwd, tree: at, commit } = makeCopy(w.ctx, RUN, BASE);
    expect(at).toBe(tree);
    expect(commit).toBe(w.branchHead());
    expectSealed(cwd);
    expect(git(["for-each-ref", "--format=%(refname) %(objectname)"], { cwd }).split("\n").sort()).toEqual(
      [`refs/flaiwheel/base ${revParse(w.repo, BASE)}`, `refs/flaiwheel/head ${w.branchHead()}`].sort(),
    );
    expect(readFileSync(join(cwd, "ok.txt"), "utf8")).toBe("ok\n");
    expect(existsSync(join(cwd, "notes.md"))).toBe(false);
    expect(git(["diff", "--name-only", "refs/flaiwheel/base", "refs/flaiwheel/head"], { cwd })).toBe("ok.txt");
  });

  test("a base that is no longer a ref tip is fetched by sha", () => {
    w = makeWorld();
    const old = revParse(w.repo, BASE);
    writeFileSync(join(w.repo, "later.txt"), "later\n");
    git(["add", "-A"], { cwd: w.repo });
    git(["commit", "-q", "-m", "later"], { cwd: w.repo });
    git(["push", "-q", "origin", "main"], { cwd: w.repo });
    git(["fetch", "-q", "origin"], { cwd: w.repo });
    expect(revParse(w.repo, BASE)).not.toBe(old);
    const { cwd, commit } = makeCopy(w.ctx, RUN, old);
    expect(commit).toBe(old);
    expect(existsSync(join(cwd, "later.txt"))).toBe(false);
    expectSealed(cwd);
  });

  test("a copy left for the run is dropped before a new one is made", () => {
    w = makeWorld();
    const { cwd } = makeCopy(w.ctx, RUN, BASE);
    writeFileSync(join(cwd, "leftover.txt"), "x");
    makeCopy(w.ctx, RUN, BASE);
    expect(existsSync(join(cwd, "leftover.txt"))).toBe(false);
  });
});

describe("worktree (SPEC §10.1)", () => {
  test("the issue's worktree on story/<issue>, created at the base, kept after", () => {
    w = makeWorld();
    const dir = ensureIssueWorktree(w.ctx);
    expect(dir).toBe(w.ctx.paths.worktree("issue-1"));
    expect(git(["symbolic-ref", "HEAD"], { cwd: dir })).toBe("refs/heads/story/issue-1");
    expect(revParse(dir, "HEAD")).toBe(revParse(w.repo, BASE));
    writeFileSync(join(dir, "wip.txt"), "x");
    expect(ensureIssueWorktree(w.ctx)).toBe(dir);
    expect(existsSync(join(dir, "wip.txt"))).toBe(true);
  });
});

describe("setup before a run (ruling R19)", () => {
  const files = { ".gitignore": "deps/\n" };
  const withSetup = (setup: string) => ({ ...w.ctx, config: { ...w.ctx.config, setup } });
  const env = () => ({ PATH: process.env.PATH ?? "/usr/bin:/bin", MARK: "the run's" });

  test("no setup: nothing runs, nothing is written", () => {
    w = makeWorld({ files });
    const dir = ensureIssueWorktree(w.ctx);
    expect(setupTree(w.ctx, RUN, dir, env())).toBeUndefined();
    expect(existsSync(w.ctx.paths.run(RUN).setupLog)).toBe(false);
  });

  test("in the worktree before each run, with the run's env, logged to runs/<run>/setup.log", () => {
    w = makeWorld({ files });
    const ctx = withSetup('mkdir -p deps && echo "$MARK" >> deps/count; echo installed');
    const dir = ensureIssueWorktree(ctx);
    const first = setupTree(ctx, RUN, dir, env());
    const log = w.ctx.paths.run(RUN).setupLog;
    expect(first).toEqual({ ok: true, log });
    expect(log).toBe(join(w.state, "runs", RUN, "setup.log"));
    expect(readFileSync(log, "utf8")).toBe("installed\n");
    // a second run on the existing worktree runs it again
    expect(ensureIssueWorktree(ctx)).toBe(dir);
    expect(setupTree(ctx, "issue-1-r2", dir, env())?.ok).toBe(true);
    expect(readFileSync(join(dir, "deps", "count"), "utf8")).toBe("the run's\nthe run's\n");
  });

  test("in a copy before its run", () => {
    w = makeWorld({ files });
    const ctx = withSetup("mkdir -p deps && pwd > deps/where");
    const { cwd } = makeCopy(ctx, RUN, BASE);
    expect(setupTree(ctx, RUN, cwd, env())?.ok).toBe(true);
    expect(readFileSync(join(cwd, "deps", "where"), "utf8").trim()).toBe(realpathSync(cwd));
  });

  test("a nonzero exit is a failure, with its reason", () => {
    w = makeWorld({ files });
    const ctx = withSetup("echo broken; exit 7");
    const dir = ensureIssueWorktree(ctx);
    const log = w.ctx.paths.run(RUN).setupLog;
    expect(setupTree(ctx, RUN, dir, env())).toEqual({ ok: false, log, reason: "exit 7" });
    expect(readFileSync(log, "utf8")).toBe("broken\n");
  });

  test("a timeout is a failure, said in the log", () => {
    w = makeWorld({ files });
    const ctx = withSetup("echo start; sleep 5; echo never");
    const { cwd } = makeCopy(ctx, RUN, BASE);
    const t = Date.now();
    const r = setupTree(ctx, RUN, cwd, env(), 300);
    expect(Date.now() - t).toBeLessThan(4000);
    expect(r).toMatchObject({ ok: false, reason: "timed out after 300 ms" });
    expect(readFileSync(w.ctx.paths.run(RUN).setupLog, "utf8")).toBe("start\nsetup timed out after 300 ms\n");
  });

  test("changed paths are a failure, ignored files are fine; a worktree already dirty is not; nothing is reverted", () => {
    w = makeWorld({ files });
    const dir = ensureIssueWorktree(w.ctx);
    writeFileSync(join(dir, "wip.txt"), "a previous run's\n");
    writeFileSync(join(dir, "test.sh"), "changed before\n");
    expect(setupTree(withSetup("mkdir -p deps && touch deps/x"), RUN, dir, env())?.ok).toBe(true);
    const r = setupTree(withSetup("echo more >> .gitignore; echo n > new.txt"), "issue-1-r2", dir, env());
    expect(r).toMatchObject({ ok: false, reason: "left 2 changed paths" });
    const log = readFileSync(w.ctx.paths.run("issue-1-r2").setupLog, "utf8");
    expect(log).toStartWith("setup left 2 changed paths: ");
    expect(log).toContain(".gitignore");
    expect(log).toContain("new.txt");
    expect(log).not.toContain("wip.txt");
    expect(existsSync(join(dir, "new.txt"))).toBe(true);
  });

  test("in a copy too", () => {
    w = makeWorld({ files });
    const ctx = withSetup("echo x > stray.txt");
    const { cwd } = makeCopy(ctx, RUN, BASE);
    expect(setupTree(ctx, RUN, cwd, env())).toMatchObject({ ok: false, reason: "left 1 changed paths" });
  });

  test("the log is capped at 64 KB, keeping the tail", () => {
    w = makeWorld({ files });
    const ctx = withSetup("seq 1 40000");
    const dir = ensureIssueWorktree(ctx);
    setupTree(ctx, RUN, dir, env());
    const log = w.ctx.paths.run(RUN).setupLog;
    expect(statSync(log).size).toBeLessThanOrEqual(64 * 1024);
    expect(readFileSync(log, "utf8").endsWith("40000\n")).toBe(true);
  });

  test("setup with the run's env sees the run's tmp", () => {
    w = makeWorld({ files });
    const ctx = withSetup('echo "$TMPDIR"');
    const rt = openRuntime({ ...env(), FLAIWHEEL_STATE: w.state }, w.repo);
    const dir = ensureIssueWorktree(ctx);
    expect(setupTree(ctx, RUN, dir, runEnv(rt, ctx, RUN))).toMatchObject({ ok: true });
    expect(readFileSync(w.ctx.paths.run(RUN).setupLog, "utf8")).toBe(`${join(w.state, "runs", RUN, "tmp")}\n`);
  });
});

describe("the run's shim and env (SPEC §10.3)", () => {
  test("the shim names the home, single-quoted; the env doesn't; the run's markers and the shim first on PATH", () => {
    w = makeWorld();
    const env = { PATH: "/usr/bin:/bin", HOME: "/home/you", FLAIWHEEL_REPO: w.repo, FLAIWHEEL_STATE: w.state, SOME_TOKEN: "t", CLAUDECODE: "1" };
    const rt = openRuntime(env, w.repo);
    const p = rt.paths.run(RUN);
    writeShim("/it's/home", p.shim);
    expect(readFileSync(p.shim, "utf8")).toStartWith(`#!/bin/sh\nFLAIWHEEL_REPO='/it'\\''s/home' exec '`);
    expect(statSync(p.shim).mode & 0o777).toBe(0o555);
    writeShim(w.repo, p.shim); // again, as a launch tried again does
    expect(readFileSync(p.shim, "utf8")).toContain(`FLAIWHEEL_REPO='${w.repo}'`);

    const runEnvOf = runEnv(rt, w.ctx, RUN);
    expect(runEnvOf.FLAIWHEEL_REPO).toBeUndefined();
    expect(runEnvOf).toMatchObject({
      FLAIWHEEL_STATE: w.state,
      FLAIWHEEL_RUN: RUN,
      FLAIWHEEL_ISSUE: "issue-1",
      FLAIWHEEL_BRIEF: p.brief,
      FLAIWHEEL_OUT: p.out,
      PATH: `${p.bin}:/usr/bin:/bin`,
      HOME: "/home/you",
      SOME_TOKEN: "t",
      // the claude adapter removes the calling session's variables itself
      CLAUDECODE: "1",
    });
  });

  test("TMPDIR, TMP and TEMP are the run's tmp folder in the state, over the caller's", () => {
    w = makeWorld();
    const rt = openRuntime({ PATH: "/usr/bin:/bin", FLAIWHEEL_STATE: w.state, TMPDIR: "/var/folders/x", TMP: "/tmp", TEMP: "/tmp" }, w.repo);
    const tmp = rt.paths.run(RUN).tmp;
    expect(tmp).toBe(join(w.state, "runs", RUN, "tmp"));
    expect(runEnv(rt, w.ctx, RUN)).toMatchObject({ TMPDIR: tmp, TMP: tmp, TEMP: tmp });
  });
});
