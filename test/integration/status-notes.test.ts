/**
 * Open notes at an owner approval (issue #7, SPEC §11): `status <issue>` adds one line with the count of open notes
 * and where to read them while an `approve` goal waits for the owner; nothing with none open or only blocking ones.
 */
import { afterEach, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { issueContext, openRuntime, type Runtime } from "../../src/runtime/repo.ts";
import { renderStatus } from "../../src/runtime/status.ts";
import { makeWorld, type World } from "../helpers/world.ts";

let w: World;
afterEach(() => w?.cleanup());

const DIFF = "d".repeat(40);

function runtime(): Runtime {
  return openRuntime({ PATH: process.env.PATH, FLAIWHEEL_REPO: w.repo, FLAIWHEEL_STATE: w.state, FLAIWHEEL_NOW: "2026-12-04T10:05:00.000Z" }, w.repo);
}

/** spec-approved waiting for the owner, with these findings raised by a run issue-1-r1 (blocking or not). */
function waitingWith(rt: Runtime, findings: boolean[]): void {
  const ctx = issueContext(rt, "issue-1");
  const run = "issue-1-r1";
  ctx.journal.append("runtime", { kind: "run.planned", data: { run, goal: "spec", reason: "due, never produced", rework: false } });
  ctx.journal.append("runtime", {
    kind: "run.started",
    data: { run, goal: "spec", executor: "writer", harness: "scripted", model: null, workspace: "copy", cwd: "/nowhere", versions: {} },
  });
  findings.forEach((blocking, i) =>
    ctx.journal.append(`agent:${run}`, { kind: "finding.raised", run, data: { fid: `F${i + 1}`, blocking, title: `finding ${i + 1}`, diff: DIFF } }),
  );
  const ended = ctx.journal.append(`agent:${run}`, { kind: "run.ended", run, data: { status: "ok", files: { "spec.md": "a".repeat(64) } } });
  ctx.journal.append("runtime", { kind: "evidence", cause: ended.seq, data: { goal: "spec", ok: true, versions: {}, version: { text: "b".repeat(64) }, detail: {}, run } });
  ctx.journal.append("runtime", { kind: "waiting", data: { goal: "spec-approved", who: "owner", versions: { spec: "b".repeat(64) } } });
}

const added = (out: string) => out.split("\n").filter((l) => /open note/.test(l));

test("an owner approve wait with 2 open notes: one line, the count and where to read them", () => {
  w = makeWorld();
  const rt = runtime();
  waitingWith(rt, [false, false]);
  mkdirSync(rt.paths.run("issue-1-r1").inputs, { recursive: true });
  writeFileSync(`${rt.paths.run("issue-1-r1").inputs}/findings.md`, "x");
  const out = renderStatus(rt, "issue-1");
  expect(out).toContain("⏸ waiting for you");
  expect(added(out)).toEqual([`  ${"notes".padEnd(16)}2 open notes (F1, F2): read ${rt.paths.run("issue-1-r1").inputs}/findings.md`]);
  expect(renderStatus(rt, "issue-1", { forAgent: true })).not.toContain("->");
});

test("no findings.md written yet: the line points to the journal", () => {
  w = makeWorld();
  const rt = runtime();
  waitingWith(rt, [false]);
  expect(added(renderStatus(rt, "issue-1"))).toEqual([`  ${"notes".padEnd(16)}1 open note (F1): read flaiwheel journal issue-1`]);
});

test("no open finding, or only blocking ones: nothing added", () => {
  w = makeWorld();
  const rt = runtime();
  waitingWith(rt, []);
  const none = renderStatus(rt, "issue-1");
  expect(added(none)).toEqual([]);
  w.cleanup();
  w = makeWorld();
  const rt2 = runtime();
  waitingWith(rt2, [true]);
  expect(added(renderStatus(rt2, "issue-1"))).toEqual([]);
});
