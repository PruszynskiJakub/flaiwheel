/**
 * Idle and swap through the CLI (GOLDENS 20 to 23): an issue unassigned and assigned again, a policy label changed
 * mid-story and mid-run, and the policy label mistakes the waiting list names.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ScriptStep } from "../../src/adapters/harness-scripted.ts";
import { LocalTracker } from "../../src/adapters/tracker-local.ts";
import { CliWorld, entryLines, HAPPY } from "../helpers/cli-world.ts";
import { editedCopy } from "../helpers/load.ts";

let w: CliWorld | undefined;
afterEach(() => {
  w?.cleanup();
  w = undefined;
});

const DAY = 86_400_000;

/** The spec run kills the tick that launched it and stays alive: at the next tick its run is still live. */
const KILL_TICK: ScriptStep[] = [{ sh: "kill -9 $(ps -o ppid= -p $PPID)" }, { sleep: 30_000 }];

/** A person changes issue `n` on the tracker. */
function relabel(world: CliWorld, n: number, change: { labels?: string[]; assignee?: string | null }): void {
  const tracker = new LocalTracker(join(world.repo, "issues"));
  const { number: _, ...issue } = tracker.get(n);
  tracker.write(n, { ...issue, ...change });
}

describe("idle", () => {
  test("GOLDENS 21: unassigned while waiting for an approval: idle, no escalation; assigned again, the wait clock starts again", () => {
    w = new CliWorld({ agents: HAPPY });
    const t0 = Date.now();
    w.now = new Date(t0).toISOString();
    expect(entryLines(w.tick()).at(-1)).toMatch(/^issue-1:8 runtime waiting spec-approved for owner · spec \S+$/);
    expect(w.waitingMd()).toContain("issue-1 spec-approved");

    relabel(w, 1, { assignee: null });
    expect(entryLines(w.tick())).toEqual(["issue-1:9 world observed issue #1 (labels flaiwheel, policy:story, no assignee)"]);
    w.now = new Date(t0 + 4 * DAY).toISOString();
    expect(w.tick()).toEqual(["nothing to do"]);
    const status = w.ok(["status", "issue-1"]);
    expect(status[0]).toBe('story issue-1  "Add ok file"  idle (not assigned to you)');
    expect(status.some((l) => /spec-approved +⏸ waiting for you · spec \S+ -> flaiwheel approve issue-1 spec-approved/.test(l))).toBe(true);
    expect(w.ok(["status"])).toEqual(["issue-1  story  idle (not assigned to you)"]);
    expect(w.waitingMd()).toBe("");

    relabel(w, 1, { assignee: "you" });
    expect(entryLines(w.tick())).toEqual(["issue-1:10 world observed issue #1 (labels flaiwheel, policy:story, assignee you)"]);
    expect(w.waitingMd()).toContain("issue-1 spec-approved");
    w.now = new Date(t0 + 6 * DAY).toISOString();
    expect(w.tick()).toEqual(["nothing to do"]);
    expect(w.ok(["approve", "issue-1", "spec-approved"])[0]).toMatch(/^approved spec-approved · spec \S+ \(issue-1:11\)$/);
    expect(entryLines(w.tick())[0]).toBe("issue-1:12 runtime run.planned issue-1-r2 code: due, never produced");
    expect(w.kinds()).not.toContain("escalated");
  }, 90_000);

  test("GOLDENS 23: two policy labels and a name that is no policy are idle and in waiting.md; no policy label is idle only", () => {
    w = new CliWorld({
      issues: {
        1: { title: "Two", labels: ["flaiwheel", "policy:story", "policy:hotfix"], assignee: "you" },
        2: { title: "Typo", labels: ["flaiwheel", "policy:stroy"], assignee: "you" },
        3: { title: "None", labels: ["flaiwheel"], assignee: "you" },
      },
      agents: HAPPY,
    });
    expect(entryLines(w.tick())).toEqual([
      "issue-1:1 world observed issue #1 (labels flaiwheel, policy:story, policy:hotfix, assignee you)",
      "issue-2:1 world observed issue #2 (labels flaiwheel, policy:stroy, assignee you)",
      "issue-3:1 world observed issue #3 (labels flaiwheel, assignee you)",
    ]);
    expect(w.ok(["status"])).toEqual([
      "issue-1  -  idle (two policy labels: policy:story, policy:hotfix)",
      "issue-2  -  idle (policy:stroy: no such policy)",
      "issue-3  -  idle (no policy label)",
    ]);
    const waiting = w.waitingMd();
    expect(waiting).toContain("# Waiting for you");
    expect(waiting).toContain("- issue-1 two policy labels: keep one");
    expect(waiting).toContain("- issue-2 policy:stroy is no policy: hotfix, story, triage");
    expect(waiting).not.toContain("issue-3");

    relabel(w, 1, { labels: ["flaiwheel", "policy:hotfix"] });
    expect(entryLines(w.tick()).slice(0, 2)).toEqual([
      "issue-1:2 world observed issue #1 (labels flaiwheel, policy:hotfix, assignee you)",
      'issue-1:3 runtime issue.started hotfix "Two" (issue #1, 10 goals pinned)',
    ]);
    expect(w.waitingMd()).not.toContain("issue-1 two policy labels");
    expect(w.waitingMd()).toContain("- issue-2 policy:stroy is no policy: hotfix, story, triage");
    for (const issue of ["issue-2", "issue-3"]) expect(w.kinds(issue)).toEqual(["observed"]);
  }, 90_000);

  test("a started issue given a second policy label goes idle and is in waiting.md until one is removed", () => {
    w = new CliWorld({ agents: HAPPY });
    w.tick();
    relabel(w, 1, { labels: ["flaiwheel", "policy:story", "policy:hotfix"] });
    expect(entryLines(w.tick())).toEqual(["issue-1:9 world observed issue #1 (labels flaiwheel, policy:story, policy:hotfix, assignee you)"]);
    expect(w.ok(["status"])).toEqual(["issue-1  story  idle (two policy labels: policy:story, policy:hotfix)"]);
    expect(w.waitingMd()).toBe("# Waiting for you\n\n- issue-1 two policy labels: keep one\n");
    relabel(w, 1, { labels: ["flaiwheel", "policy:story"] });
    entryLines(w.tick());
    expect(w.waitingMd()).toContain("issue-1 spec-approved");
    expect(w.waitingMd()).not.toContain("keep one");
  }, 90_000);

  test("an idle issue that never started and leaves the list: observed left the list, gone from status and waiting.md", () => {
    w = new CliWorld({ issues: { 1: { title: "Two", labels: ["flaiwheel", "policy:story", "policy:hotfix"], assignee: "you" } }, agents: HAPPY });
    w.tick();
    expect(w.waitingMd()).toContain("- issue-1 two policy labels: keep one");
    new LocalTracker(join(w.repo, "issues")).close(1);
    expect(entryLines(w.tick())).toEqual(["issue-1:2 world observed issue #1 (left the list)"]);
    expect(w.ok(["status"])).toEqual(["no issues"]);
    expect(w.waitingMd()).toBe("");
    expect(w.kinds()).toEqual(["observed", "observed"]);
  }, 90_000);

  test("unassigned while a run is live: run.stopped idle, its copy dropped; assigned again, a new run is planned", () => {
    w = new CliWorld({ agents: { ...HAPPY, spec: [KILL_TICK] } });
    expect(w.run(["tick"]).code).not.toBe(0);
    expect(w.kinds().at(-1)).toBe("run.started");
    relabel(w, 1, { assignee: null });
    expect(entryLines(w.tick())).toEqual([
      "issue-1:6 world observed issue #1 (labels flaiwheel, policy:story, no assignee)",
      "issue-1:7 runtime run.stopped issue-1-r1 idle",
    ]);
    expect(existsSync(join(w.state, "copies", "issue-1-r1"))).toBe(false);
    expect(w.ok(["status"])).toEqual(["issue-1  story  idle (not assigned to you)"]);
    relabel(w, 1, { assignee: "you" });
    const t = entryLines(w.tick());
    expect(t[0]).toBe("issue-1:8 world observed issue #1 (labels flaiwheel, policy:story, assignee you)");
    expect(t.some((l) => / run.planned issue-1-r2 spec: /.test(l))).toBe(true);
    expect(w.kinds()).not.toContain("escalated");
  }, 90_000);
});

describe("withdrawn", () => {
  test("a started issue, not finished, whose flaiwheel label is removed leaves the list and closes withdrawn", () => {
    w = new CliWorld({ agents: HAPPY });
    expect(entryLines(w.tick()).at(-1)).toMatch(/^issue-1:8 runtime waiting spec-approved for owner/);
    relabel(w, 1, { labels: ["policy:story"] });
    expect(entryLines(w.tick())).toEqual(["issue-1:9 world observed issue #1 (left the list)", "issue-1:10 runtime issue.closed withdrawn"]);
    expect(w.ok(["status"])).toEqual(["issue-1  story  closed withdrawn"]);
    expect(w.waitingMd()).toBe("");
  }, 90_000);
});

describe("swap", () => {
  test("GOLDENS 20: triage finishes; a swap to policy:story carries the same issue on", () => {
    const answer: ScriptStep[] = [{ write: { path: "$FLAIWHEEL_OUT/comment.md", content: "A small change: add ok.txt.\n" } }, { cli: ["end", "ok"] }];
    w = new CliWorld({
      issues: { 1: { title: "Add ok file", labels: ["flaiwheel", "policy:triage"], assignee: "you" } },
      agents: { ...HAPPY, answer: [answer] },
    });
    expect(entryLines(w.tick()).at(-1)).toBe("issue-1:8 runtime action.finished comment issue-1/comment/1 ok · 1 comment");
    expect(w.tick()).toEqual(["nothing to do"]);
    expect(w.ok(["status", "issue-1"]).slice(0, 4)).toEqual([
      'triage issue-1  "Add ok file"  finished comment · idle',
      "",
      expect.stringMatching(/^  answer   ✓ writer issue-1-r1 · text [0-9a-f]{64}$/),
      "  comment  ✓ 1 comment",
    ]);

    relabel(w, 1, { labels: ["flaiwheel", "policy:story"] });
    const t = entryLines(w.tick());
    expect(t.slice(0, 4)).toEqual([
      "issue-1:9 world observed issue #1 (labels flaiwheel, policy:story, assignee you)",
      "issue-1:10 runtime policy.swapped triage to story (12 goals pinned)",
      `issue-1:11 world observed base main ${t[2]!.split(" ").at(-1)}`,
      "issue-1:12 runtime run.planned issue-1-r2 spec: due, never produced",
    ]);
    expect(t.at(-1)).toMatch(/^issue-1:16 runtime waiting spec-approved for owner · spec /);
    expect(w.ok(["status", "issue-1"])[0]).toBe('story issue-1  "Add ok file"');
    expect(readFileSync(join(w.state, "runs", "issue-1-r2", "inputs", "issue.md"), "utf8")).toContain("A small change: add ok.txt.");
    const kinds = w.kinds();
    expect(kinds.filter((k) => k === "issue.started")).toHaveLength(1);
    expect(kinds.filter((k) => k === "policy.swapped")).toHaveLength(1);
  }, 90_000);

  test("a swap mid-run: the live run stops first (run.stopped swap), then the new graph is pinned", () => {
    w = new CliWorld({ agents: { ...HAPPY, spec: [KILL_TICK] } });
    expect(w.run(["tick"]).code).not.toBe(0);
    expect(w.kinds().at(-1)).toBe("run.started");
    relabel(w, 1, { labels: ["flaiwheel", "policy:hotfix"] });
    const t = entryLines(w.tick());
    expect(t.slice(0, 3)).toEqual([
      "issue-1:6 world observed issue #1 (labels flaiwheel, policy:hotfix, assignee you)",
      "issue-1:7 runtime run.stopped issue-1-r1 swap",
      "issue-1:8 runtime policy.swapped story to hotfix (10 goals pinned)",
    ]);
    expect(t.some((l) => / run.planned issue-1-r2 code: due, never produced$/.test(l))).toBe(true);
    expect(existsSync(join(w.state, "copies", "issue-1-r1"))).toBe(false);
    expect(w.kinds()).not.toContain("escalated");
  }, 90_000);

  test("GOLDENS 22: a swap at an open escalation answers it; the journal says so", () => {
    const stuck: ScriptStep[] = [{ cli: ["end", "stuck", "--note", "no idea"] }];
    w = new CliWorld({ agents: { ...HAPPY, spec: [stuck] } });
    const first = entryLines(w.tick());
    expect(first.at(-1)).toBe("issue-1:8 runtime waiting escalation for owner");
    relabel(w, 1, { labels: ["flaiwheel", "policy:hotfix"] });
    const t = entryLines(w.tick());
    expect(t.slice(0, 2)).toEqual([
      "issue-1:9 world observed issue #1 (labels flaiwheel, policy:hotfix, assignee you)",
      "issue-1:10 runtime policy.swapped story to hotfix (10 goals pinned) · answers the escalation",
    ]);
    expect(w.kinds()).not.toContain("decided");
    expect(w.ok(["status", "issue-1"]).some((l) => l.includes("escalation"))).toBe(false);
    expect(w.kinds().filter((k) => k === "escalated")).toHaveLength(1);
  }, 90_000);

  test("a swap is made while another policy file is refused; a label naming the refused one is idle with why", () => {
    w = new CliWorld({ agents: HAPPY });
    w.tick();
    mkdirSync(join(w.repo, ".flaiwheel", "policies"), { recursive: true });
    writeFileSync(join(w.repo, ".flaiwheel", "policies", "triage.yaml"), editedCopy("triage", { goals: { nope: "{ run: lint }" } }));
    relabel(w, 1, { labels: ["flaiwheel", "policy:hotfix"] });
    expect(entryLines(w.tick()).slice(0, 2)).toEqual([
      "issue-1:9 world observed issue #1 (labels flaiwheel, policy:hotfix, assignee you)",
      "issue-1:10 runtime policy.swapped story to hotfix (10 goals pinned)",
    ]);
    relabel(w, 1, { labels: ["flaiwheel", "policy:triage"] });
    w.tick();
    expect(w.ok(["status"])).toEqual(["issue-1  hotfix  idle (policy:triage: no such policy)"]);
    expect(w.waitingMd()).toContain("- issue-1 policy:triage is no policy: hotfix, story");
  }, 90_000);
});
