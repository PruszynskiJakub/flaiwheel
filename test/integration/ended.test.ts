/**
 * An ended run's process tree before a launch (live run findings, 7): a tree that goes by itself within the grace is
 * never killed; one still there after it is killed; nothing is left either way. The waits yield to the event loop,
 * so a child of this very process is reaped (an unreaped zombie would still hold its group).
 */
import { afterEach, expect, test, setDefaultTimeout } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { readHistory } from "../../src/kernel/history.ts";
import { stopEndedRunsGently } from "../../src/runtime/ended.ts";
import { issueContext, openRuntime, type Runtime } from "../../src/runtime/repo.ts";
import { makeWorld, type World } from "../helpers/world.ts";
import { SPAWNING } from "../helpers/spawning.ts";

setDefaultTimeout(SPAWNING);

let w: World;
afterEach(() => w.cleanup());

function runtime(): Runtime {
  return openRuntime({ PATH: process.env.PATH, FLAIWHEEL_REPO: w.repo, FLAIWHEEL_STATE: w.state, FLAIWHEEL_NOW: "2026-12-04T10:05:00.000Z" }, w.repo);
}

/** An ended claude run whose pid file names a detached `sleep <seconds>`. */
function endedRun(rt: Runtime, seconds: string) {
  const run = "issue-1-r1";
  const ctx = issueContext(rt, "issue-1");
  ctx.journal.append("runtime", { kind: "run.planned", data: { run, goal: "spec", reason: "due, never produced", rework: false } });
  ctx.journal.append("runtime", {
    kind: "run.started",
    data: { run, goal: "spec", executor: "writer", harness: "claude", model: null, workspace: "copy", cwd: "/nowhere", versions: {} },
  });
  ctx.journal.append(`agent:${run}`, { kind: "run.ended", run, data: { status: "ok" } });
  const child = Bun.spawn(["sleep", seconds], { stdio: ["ignore", "ignore", "ignore"], detached: true });
  mkdirSync(rt.paths.run(run).dir, { recursive: true });
  writeFileSync(rt.paths.run(run).pid, `${child.pid}\n`);
  return { ctx, child };
}

test("a tree that goes within the grace is not killed", async () => {
  w = makeWorld();
  const { ctx, child } = endedRun(runtime(), "0.3");
  expect(await stopEndedRunsGently(ctx, readHistory(ctx.journal.entries), 2_000)).toEqual([]);
  expect(await child.exited).toBe(0);
  expect(child.signalCode).toBeNull();
});

test("a tree still there after the grace is killed, and nothing is left", async () => {
  w = makeWorld();
  const { ctx, child } = endedRun(runtime(), "30");
  const t0 = Date.now();
  expect(await stopEndedRunsGently(ctx, readHistory(ctx.journal.entries), 200)).toEqual([]);
  expect(Date.now() - t0).toBeGreaterThanOrEqual(200);
  await child.exited;
  expect(child.signalCode).toBe("SIGKILL");
});
