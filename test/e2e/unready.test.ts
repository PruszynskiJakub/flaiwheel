/**
 * Back to draft (SPEC §7.4, §8 mark-ready; ruling R8), through the CLI: the live case of issue-8. The PR is marked
 * ready, the base moves with a conflicting change and update-branch fails: flaiwheel returns the PR to draft under
 * a receipt, the coder resolves the conflict, review and the PR body go round again, the owner approves again, the
 * PR is marked ready again, and the merge closes the issue.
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
    "issue-1:31 runtime door.requested mark-ready issue-1/ready/1",
    "issue-1:32 runtime door.finished mark-ready issue-1/ready/1 ok · PR #1 ready",
    "issue-1:33 world observed pr-merged #1 · open",
    "issue-1:34 runtime waiting merged for world · PR #1",
  ]);
  expect(w.forge().get(1).draft).toBe(false);

  w.ok(["world", "push-base", "ok.txt", "ko"]);
  const moved = entryLines(w.tick());
  expect(moved.slice(0, 6).map((l) => l.replace(/ [0-9a-f]{40}$/, " <base>"))).toEqual([
    "issue-1:35 world observed base main <base>",
    "issue-1:36 runtime door.requested mark-ready issue-1/ready/undo-1",
    "issue-1:37 runtime door.finished mark-ready issue-1/ready/undo-1 ok · PR #1 back to draft",
    "issue-1:38 runtime door.requested update-branch issue-1/up-to-date/2",
    "issue-1:39 runtime door.finished update-branch issue-1/up-to-date/2 failed · merge conflict: ok.txt",
    "issue-1:40 runtime run.planned issue-1-r5 code from up-to-date: failed (merge conflict: ok.txt), rework 1 of 2",
  ]);
  expect(w.forge().get(1)).toMatchObject({ state: "open", draft: true });
  // while the PR is a draft, merged is not waiting: its wait closed with the undo
  expect(w.waitingMd()).not.toContain("merged");
  expect(w.ok(["status", "issue-1"]).find((l) => l.trimStart().startsWith("merged"))).toMatch(/○ needs ready$/);

  w.tick(); // review
  w.tick(); // the PR body, pr pushed, up-to-date ok, ready-approved asked again
  expect(w.forge().get(1).draft).toBe(true);
  expect(w.waitingMd()).toContain("ready-approved");
  w.ok(["approve", "issue-1", "ready-approved"]);
  const again = entryLines(w.tick());
  expect(again.map((l) => l.replace(/^issue-1:\d+ /, ""))).toEqual([
    "runtime door.requested mark-ready issue-1/ready/2",
    "runtime door.finished mark-ready issue-1/ready/2 ok · PR #1 ready",
    "runtime waiting merged for world · PR #1",
  ]);
  expect(w.forge().get(1)).toMatchObject({ draft: false, keys: ["issue-1/pr/1", "issue-1/ready/1", "issue-1/ready/undo-1", "issue-1/pr/2", "issue-1/ready/2"] });

  w.ok(["world", "merge", "1"]);
  expect(entryLines(w.tick()).map((l) => l.replace(/^issue-1:\d+ /, ""))).toEqual(["world observed pr-merged #1 · merged", "runtime issue.closed merged"]);
  const fins = w.entries().filter((e) => e.kind === "door.finished" && e.data.goal === "ready");
  expect(fins.map((e) => (e.kind === "door.finished" ? [e.data.key, e.data.ok] : []))).toEqual([
    ["issue-1/ready/1", true],
    ["issue-1/ready/undo-1", true],
    ["issue-1/ready/2", true],
  ]);
}, 180_000);
