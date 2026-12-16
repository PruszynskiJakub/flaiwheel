/**
 * Back to draft (SPEC §7.4, §8 mark-ready; rulings R8, R14), through the CLI: the live case of issue-8. The PR is marked
 * ready, the base moves with a conflicting change and update-branch fails: flaiwheel returns the PR to draft under
 * a receipt, the coder resolves the conflict, review and the PR body go round again, the owner approves again, the
 * PR is marked ready again, and the merge closes the issue. A clean base move under a ready PR takes the undo too,
 * then the PR is marked ready again with no question (R20).
 */
import { afterEach, expect, test } from "bun:test";
import type { ScriptStep } from "../../src/adapters/harness-scripted.ts";
import { CliWorld, CODE_RUN, entryLines, reviewRun, SPEC_RUN } from "../helpers/cli-world.ts";

let w: CliWorld | undefined;
afterEach(() => {
  w?.cleanup();
  w = undefined;
});

/** GOLDENS 12's rework: merge the base, resolve ok.txt back to ok, commit the merge. */
const MERGE_RUN: ScriptStep[] = [{ sh: "git merge -q origin/main" }, { write: { path: "ok.txt", content: "ok\n" } }, { commit: "merge main" }, { cli: ["end", "ok"] }];

test("ready, a conflicting base move: the PR goes back to draft, is reworked, approved and marked ready again", () => {
  w = new CliWorld({ agents: { spec: [SPEC_RUN], code: [CODE_RUN, MERGE_RUN], review: [reviewRun(), reviewRun()] } });
  w.tick();
  w.ok(["approve", "issue-1", "spec-approved"]);
  w.tick();
  w.tick();
  w.tick();
  w.ok(["approve", "issue-1", "ready-approved"]);
  expect(entryLines(w.tick())).toEqual([
    "issue-1:31 runtime action.requested mark-ready issue-1/ready/1",
    "issue-1:32 runtime action.finished mark-ready issue-1/ready/1 ok · PR #1 ready",
    "issue-1:33 world observed pr-merged #1 · open",
    "issue-1:34 runtime waiting merged for world · PR #1",
  ]);
  expect(w.forge().get(1).draft).toBe(false);

  w.ok(["world", "push-base", "ok.txt", "ko"]);
  const moved = entryLines(w.tick());
  // R20: the stale up-to-date calls for the undo, alone, before update-branch; its failure takes no second one
  expect(moved.slice(0, 6).map((l) => l.replace(/ [0-9a-f]{40}$/, " <base>"))).toEqual([
    "issue-1:35 world observed base main <base>",
    "issue-1:36 runtime action.requested mark-ready issue-1/ready/undo-1",
    "issue-1:37 runtime action.finished mark-ready issue-1/ready/undo-1 ok · PR #1 back to draft",
    "issue-1:38 runtime action.requested update-branch issue-1/up-to-date/2",
    "issue-1:39 runtime action.finished update-branch issue-1/up-to-date/2 failed · merge conflict: ok.txt",
    "issue-1:40 runtime run.planned issue-1-r5 code from up-to-date: failed (merge conflict: ok.txt), rework 1 of 2",
  ]);
  expect(w.forge().get(1)).toMatchObject({ state: "open", draft: true });
  // while the PR is a draft, merged is not waiting: its wait closed with the undo
  expect(w.waitingMd()).not.toContain("merged");
  expect(w.ok(["status", "issue-1"]).find((l) => l.trimStart().startsWith("merged"))).toMatch(/○ requires ready$/);

  w.tick(); // review
  w.tick(); // the PR body, pr pushed, up-to-date ok, ready-approved asked again
  expect(w.forge().get(1).draft).toBe(true);
  expect(w.waitingMd()).toContain("ready-approved");
  w.ok(["approve", "issue-1", "ready-approved"]);
  const again = entryLines(w.tick());
  expect(again.map((l) => l.replace(/^issue-1:\d+ /, ""))).toEqual([
    "runtime action.requested mark-ready issue-1/ready/2",
    "runtime action.finished mark-ready issue-1/ready/2 ok · PR #1 ready",
    "runtime waiting merged for world · PR #1",
  ]);
  expect(w.forge().get(1)).toMatchObject({ draft: false, keys: ["issue-1/pr/1", "issue-1/ready/1", "issue-1/ready/undo-1", "issue-1/pr/2", "issue-1/ready/2"] });

  w.ok(["world", "merge", "1"]);
  expect(entryLines(w.tick()).map((l) => l.replace(/^issue-1:\d+ /, ""))).toEqual(["world observed issue #1 (left the list)", "world observed pr-merged #1 · merged", "runtime issue.closed merged"]);
  const fins = w.entries().filter((e) => e.kind === "action.finished" && e.data.goal === "ready");
  expect(fins.map((e) => (e.kind === "action.finished" ? [e.data.key, e.data.ok] : []))).toEqual([
    ["issue-1/ready/1", true],
    ["issue-1/ready/undo-1", true],
    ["issue-1/ready/2", true],
  ]);
}, 180_000);

test("ready, a clean base move: back to draft, merged, pushed, retested, marked ready again with no question (R20)", () => {
  w = new CliWorld({ agents: { spec: [SPEC_RUN], code: [CODE_RUN], review: [reviewRun()] } });
  w.tick();
  w.ok(["approve", "issue-1", "spec-approved"]);
  w.tick();
  w.tick();
  w.tick();
  w.ok(["approve", "issue-1", "ready-approved"]);
  w.tick();
  const keys = w.forge().get(1).keys;
  expect(w.forge().get(1).draft).toBe(false);

  w.ok(["world", "push-base", "other.txt", "x"]);
  const moved = entryLines(w.tick()).map((l) => l.replace(/^issue-1:\d+ /, "").replace(/ [0-9a-f]{40}$/, " <base>"));
  expect(moved.filter((l) => l.startsWith("runtime action.finished") || l.startsWith("runtime evidence") || l.startsWith("runtime waiting"))).toEqual([
    "runtime action.finished mark-ready issue-1/ready/undo-1 ok · PR #1 back to draft",
    expect.stringMatching(/^runtime action\.finished update-branch issue-1\/up-to-date\/2 ok · merged /),
    expect.stringMatching(/^runtime evidence tests ok · tree /),
    expect.stringMatching(/^runtime action\.finished open-pr issue-1\/pr\/2 ok · PR #1 already at /),
    "runtime action.finished mark-ready issue-1/ready/2 ok · PR #1 ready", // ready-approved holds: the diff did not change
    "runtime waiting merged for world · PR #1", // asked anew: the undo closed the wait before it
  ]);
  expect(moved.some((l) => l.includes("waiting ready-approved") || l.includes("run.planned"))).toBe(false);
  // the PR went draft, then ready again: two mark-ready writes added (open-pr/2 found the remote already at the merge, a lookup)
  expect(w.forge().get(1)).toMatchObject({ draft: false, keys: [...keys, "issue-1/ready/undo-1", "issue-1/ready/2"] });
  expect(w.ok(["status", "issue-1"]).find((l) => l.trimStart().startsWith("ready "))).toMatch(/✓/);

  w.ok(["world", "merge", "1"]);
  expect(entryLines(w.tick()).map((l) => l.replace(/^issue-1:\d+ /, ""))).toEqual(["world observed issue #1 (left the list)", "world observed pr-merged #1 · merged", "runtime issue.closed merged"]);
}, 180_000);
