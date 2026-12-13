/**
 * An agent's `flaiwheel check <name>` (SPEC §9) runs the check once per command: a JournalConflict (a tick wrote
 * while the check ran) only redoes the evidence append. If the run is no longer live, or newer evidence for the goal
 * at the same tree is there, nothing is appended and the reply says so.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { agentCommand } from "../../src/runtime/agent.ts";
import { issueContext, openRuntime, type Runtime } from "../../src/runtime/repo.ts";
import { makeWorld, type World } from "../helpers/world.ts";

let w: World;
afterEach(() => w.cleanup());

const RUN = "issue-1-r1";

function runtime(): Runtime {
  return openRuntime({ PATH: process.env.PATH, FLAIWHEEL_REPO: w.repo, FLAIWHEEL_STATE: w.state, FLAIWHEEL_NOW: "2026-12-04T10:05:00.000Z" }, w.repo);
}

/** Shell that appends one entry at the journal's head, unlocked (nothing else writes while the check runs). */
function appendLine(journal: string, author: string, kind: string, data: string, run?: string): string {
  const env = `"v":2,"seq":%d,"id":"issue-1:%d","at":"2026-12-04T10:05:00.000Z","issue":"issue-1","author":"${author}"${run ? `,"run":"${run}"` : ""}`;
  const line = `{${env},"kind":"${kind}","data":${data}}\\n`;
  return `n=$(($(wc -l < '${journal}') + 1)); printf '${line}' $n $n >> '${journal}'`;
}

/** A world whose `tests` check counts its runs and runs `during` while it runs; a code run started on its worktree. */
function setup(during: (journal: string) => string): { rt: Runtime; count: string } {
  w = makeWorld({ checks: { tests: `echo x >> COUNT; ${during("JOURNAL")}` } });
  const wt = w.worktree();
  w.build({ "ok.txt": "ok\n" });
  // the check's command, with the real paths and the tree it will see
  const count = join(w.root, "count");
  const yaml = join(w.repo, ".flaiwheel", "repo.yaml");
  const text = readFileSync(yaml, "utf8");
  writeFileSync(yaml, text.replaceAll("COUNT", count).replaceAll("JOURNAL", w.ctx.paths.journal("issue-1")).replaceAll("TREE", w.branchTree()));
  const rt = runtime();
  const ctx = issueContext(rt, "issue-1");
  ctx.journal.append("runtime", { kind: "run.planned", data: { run: RUN, goal: "code", reason: "due, never produced", rework: false } });
  ctx.journal.append("runtime", {
    kind: "run.started",
    data: { run: RUN, goal: "code", executor: "coder", harness: "scripted", model: null, workspace: "worktree", cwd: wt, versions: {} },
  });
  return { rt, count };
}

const entries = (rt: Runtime) => issueContext(rt, "issue-1").journal.entries;
const evidence = (rt: Runtime) => entries(rt).filter((e) => e.kind === "evidence" && e.data.goal === "tests");
const check = (rt: Runtime) => agentCommand(rt, RUN, "check", { positional: ["tests"] });
const logs = (n: number) => join(w.state, "logs", `${RUN}-tests-${n}.log`);

describe("an agent's check runs once per command (SPEC §9)", () => {
  test("a journal entry written while the check runs: one run, one log, one evidence", () => {
    const { rt, count } = setup((j) => appendLine(j, "world", "observed", '{"name":"probe","key":"x","value":%d}'));
    const r = check(rt);
    expect(r.code).toBe(0);
    expect(readFileSync(count, "utf8")).toBe("x\n");
    expect(existsSync(logs(1))).toBe(true);
    expect(existsSync(logs(2))).toBe(false);
    expect(evidence(rt)).toHaveLength(1);
    expect(entries(rt).at(-1)).toMatchObject({ kind: "evidence", run: RUN });
  }, 30_000);

  test("the run is no longer live when the check ends: nothing recorded, said in the reply", () => {
    const { rt, count } = setup((j) => appendLine(j, "runtime", "run.crashed", `{"run":"${RUN}"}`));
    const r = check(rt);
    expect(r.code).toBe(0);
    expect(r.out).toHaveLength(1);
    expect(r.out[0]).toContain(`(log: ${logs(1)})`);
    expect(r.out[0]).toEndWith(`; not recorded: ${RUN} is no longer live`);
    expect(readFileSync(count, "utf8")).toBe("x\n");
    expect(existsSync(logs(2))).toBe(false);
    expect(evidence(rt)).toHaveLength(0);
  }, 30_000);

  test("newer evidence for the goal at the same tree when the check ends: nothing recorded, said in the reply", () => {
    const data = '{"goal":"tests","ok":true,"versions":{"$files":"TREE"},"version":{},"detail":{}}';
    const { rt, count } = setup((j) => appendLine(j, "runtime", "evidence", data));
    const r = check(rt);
    expect(r.code).toBe(0);
    expect(r.out[0]).toEndWith(`; not recorded: newer evidence for tests at ${w.branchTree()}`);
    expect(readFileSync(count, "utf8")).toBe("x\n");
    expect(evidence(rt)).toHaveLength(1); // only the one written meanwhile
    expect(evidence(rt)[0]!.run).toBeUndefined();
  }, 30_000);
});
