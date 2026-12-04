import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkEvidence, LOG_CAP, runCheck } from "../../src/vocab/producers/check.io.ts";
import { git } from "../../src/util/git.ts";
import { makeWorld, type World } from "../helpers/world.ts";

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

describe("checks (SPEC §9)", () => {
  test("passes in a fresh checkout of the tree; versions keyed by the on: target; the checkout is removed", () => {
    w = makeWorld();
    const tree = w.build({ "ok.txt": "ok\n" });
    const out = runCheck(w.ctx, req(tree));
    expect(out.ok).toBe(true);
    expect(out.versions).toEqual({ code: tree });
    expect(out.detail).toMatchObject({ summary: `tests passed at ${tree}`, exit: 0 });
    expect(out.detail.log).toBe(join(w.home, "logs", "issue-1-tests-1.log"));
    expect(existsSync(w.ctx.paths.checkout("issue-1", tree))).toBe(false);
    expect(readdirSync(join(w.home, "checkouts"))).toEqual([]);
    expect(git(["worktree", "list", "--porcelain"], { cwd: w.repo })).not.toContain("checkouts");
    // the next log gets the next number
    expect(runCheck(w.ctx, req(tree)).detail.log).toBe(join(w.home, "logs", "issue-1-tests-2.log"));
    const ev = checkEvidence("tests", out);
    expect(ev).toEqual({ kind: "evidence", data: { goal: "tests", ok: true, class: "computed", versions: { code: tree }, product: {}, detail: out.detail } });
    expect(checkEvidence("tests", out, "issue-1-r2").data).toMatchObject({ run: "issue-1-r2" });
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
    expect(out.detail.log).toBe(join(w.home, "logs", "issue-1-r2-tests-1.log"));
    // an older tree on the branch is checked as it was
    const t0 = git(["rev-parse", "main^{tree}"], { cwd: w.repo });
    const old = runCheck(w.ctx, req(t0));
    expect(old.ok).toBe(false);
    expect(old.versions).toEqual({ code: t0 });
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
