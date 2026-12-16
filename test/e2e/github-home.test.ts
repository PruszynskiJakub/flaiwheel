/**
 * A home on GitHub end to end through the CLI (SPEC §3, §8.2, §12; rulings R10-R12), over the fake gh
 * (test/helpers/fake-gh.ts; never the real API): GOLDENS 1's story with the issue from GitHub, the PR opened as a
 * draft, a review thread as a PR comment, ready, and merged by a person on GitHub; and a tick that can't reach GitHub
 * notes gh's failure and leaves the journal whole.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CliWorld, entryLines, HAPPY } from "../helpers/cli-world.ts";
import { fakeGh, fakeIssue, type FakeGh } from "../helpers/fake-gh.ts";

const GITHUB_REPO = `owner: you
tracker: { kind: github, repo: you/home }
forge: { kind: github, repo: you/home }
checks: { tests: sh test.sh }
executors:
  coder: { harness: scripted }
  reviewer: { harness: scripted }
  writer: { harness: scripted }
`;

let w: CliWorld | undefined;
let gh: FakeGh | undefined;
afterEach(() => {
  w?.cleanup();
  gh?.cleanup();
  w = undefined;
  gh = undefined;
});

function home(): { cw: CliWorld; fake: FakeGh } {
  w = new CliWorld({ agents: HAPPY, repo: GITHUB_REPO, issues: {} });
  gh = fakeGh({
    issues: [
      fakeIssue(1, { title: "Add ok file", body: "Please add ok.txt.", labels: ["flaiwheel", "policy:story"], assignees: ["you"] }),
      fakeIssue(2, { title: "Someone else's", labels: ["flaiwheel", "policy:story"], assignees: ["bob"] }),
      fakeIssue(3, { title: "Not given to flaiwheel", labels: ["policy:story"], assignees: ["you"] }),
    ],
  });
  return { cw: w, fake: gh };
}

describe("a home on GitHub", () => {
  test("issue assigned to the owner to a PR merged on GitHub; review threads are the PR comments", () => {
    const { cw, fake } = home();
    const tick = () => entryLines(cw.named(cw.tick(fake.env)));
    const ok = (args: string[]) => cw.ok(args, fake.env);

    expect(tick().slice(0, 2)).toEqual([
      "issue-1:1 world observed issue #1 (labels flaiwheel, policy:story, assignee you)",
      'issue-1:2 runtime issue.started story "Add ok file" (issue #1, 12 goals pinned)',
    ]);
    expect(cw.entries("issue-2").map((e) => e.kind)).toEqual(["observed"]); // assigned to someone else: visible, not started
    expect(cw.entries("issue-3")).toEqual([]); // no flaiwheel label: never observed
    ok(["approve", "issue-1", "spec-approved"]);
    tick(); // code
    tick(); // review
    const opened = tick(); // description, open-pr, update-branch
    expect(opened).toContain("issue-1:25 runtime action.finished open-pr issue-1/pr/1 ok · PR #4 (draft) at T1");
    expect(opened).toContain("issue-1:26 world observed pr-comments #4 · 0 open");

    const pr = fake.state().prs[0]!;
    expect(pr).toMatchObject({ number: 4, isDraft: true, headRefName: "story/issue-1", baseRefName: "main", state: "OPEN" });
    expect(pr.body).toEndWith("Closes #1.\n\nOpened by flaiwheel for issue-1.\n\n<!-- flaiwheel: issue=issue-1 keys=issue-1/pr/1 -->");

    // a conversation comment is ignored; an unresolved review thread is a PR comment
    fake.update((s) => {
      s.prs[0]!.comments.push({ author: "bob", body: "nice" });
      s.prs[0]!.threads.push({ id: "PRRT_kwDOa1", isResolved: false, comments: [{ author: "bob", body: "rename it" }] });
    });
    const seen = tick();
    expect(seen[1]).toBe("issue-1:31 runtime run.planned issue-1-r5 code from comments: failed (1 open: PRRT_kwDOa1), rework 1 of 2");
    // the rework quotes the thread's first comment, by its node id
    const rework = readFileSync(join(cw.state, "runs", "issue-1-r5", "inputs", "rework.md"), "utf8");
    expect(rework).toContain("comment PRRT_kwDOa1 by bob");
    expect(rework).toContain("rename it");
    expect(rework).not.toContain("nice");
    expect(seen[0]).toBe("issue-1:30 world observed pr-comments #4 · 1 open (PRRT_kwDOa1)");
    fake.update((s) => {
      s.prs[0]!.threads[0]!.isResolved = true;
    });
    const resolved = tick();
    expect(resolved.some((l) => /world observed pr-comments #4 · 0 open/.test(l))).toBe(true);

    // ready on GitHub; flaiwheel never merges, the world refuses on a github home
    ok(["approve", "issue-1", "ready-approved"]);
    const ready = tick();
    expect(ready.some((l) => / action.finished mark-ready issue-1\/ready\/1 ok · PR #4 ready$/.test(l))).toBe(true);
    expect(fake.state().prs[0]!.isDraft).toBe(false);
    expect(fake.state().prs[0]!.body).toContain("keys=issue-1/pr/1,issue-1/ready/1 -->");
    const refused = cw.run(["world", "merge", "4"], fake.env);
    expect(refused.code).toBe(3);
    expect(fake.state().prs[0]!.state).toBe("OPEN");

    // the merge's `Closes #1.` closes the issue too: it leaves the list, and still closes merged (R18: a done goal first)
    fake.update((s) => {
      s.prs[0]!.state = "MERGED";
      s.issues.find((i) => i.number === 1)!.state = "CLOSED";
    });
    const merged = tick();
    expect(merged.slice(-2).map((l) => l.replace(/^issue-1:\d+ /, ""))).toEqual(["world observed pr-merged #4 · merged", "runtime issue.closed merged"]);
    expect(cw.tick(fake.env)).toEqual(["nothing to do"]);

    // flaiwheel never called merge, comment or resolve on GitHub
    const calls = fake.calls().map((c) => c.args.slice(0, 2).join(" "));
    expect(calls.filter((c) => c === "pr merge" || c === "pr comment")).toEqual([]);
    expect(fake.calls().some((c) => c.args.join(" ").includes("resolveReviewThread"))).toBe(false);
  }, 120_000);

  test("an issue closed by hand on GitHub closes withdrawn (R18); a failed list withdraws nothing; reopened, it never starts again", () => {
    const { cw, fake } = home();
    const tick = () => entryLines(cw.named(cw.tick(fake.env)));
    tick();
    tick(); // waiting spec-approved
    const before = cw.entries().length;
    fake.update((s) => {
      s.issues.find((i) => i.number === 1)!.state = "CLOSED";
      s.failures.push({ match: "issue list", stderr: "HTTP 502: Bad gateway" });
    });
    const failed = cw.run(["tick"], fake.env);
    expect(failed.code).toBe(0);
    expect(failed.stderr).toContain("HTTP 502: Bad gateway");
    expect(cw.entries()).toHaveLength(before);

    fake.update((s) => {
      s.failures = [];
    });
    expect(tick()).toEqual([`issue-1:${before + 1} world observed issue #1 (left the list)`, `issue-1:${before + 2} runtime issue.closed withdrawn`]);
    expect(cw.waitingMd()).not.toContain("spec-approved");

    fake.update((s) => {
      s.issues.find((i) => i.number === 1)!.state = "OPEN";
    });
    expect(cw.tick(fake.env)).toEqual(["nothing to do"]);
    expect(cw.entries()).toHaveLength(before + 2);
  }, 60_000);

  test("an issue whose flaiwheel label is removed leaves the list and closes withdrawn", () => {
    const { cw, fake } = home();
    cw.tick(fake.env);
    fake.update((s) => {
      s.issues.find((i) => i.number === 1)!.labels = ["policy:story"];
    });
    expect(entryLines(cw.tick(fake.env)).slice(-2).map((l) => l.replace(/^issue-1:\d+ /, ""))).toEqual([
      "world observed issue #1 (left the list)",
      "runtime issue.closed withdrawn",
    ]);
  }, 60_000);

  test("GitHub unreachable: the tick notes gh's failure, appends nothing half, and the next tick goes on", () => {
    const { cw, fake } = home();
    cw.tick(fake.env);
    const before = cw.entries().length;
    fake.update((s) => {
      s.failures.push({ match: "", stderr: "error connecting to api.github.com" });
    });
    const r = cw.run(["tick"], fake.env);
    expect(r.code).toBe(0);
    expect(r.stderr).toContain("error connecting to api.github.com");
    expect(r.stderr).toContain("left for the next tick");
    expect(cw.entries()).toHaveLength(before);

    // watch goes on through ticks that fail
    const watch = cw.run(["watch", "--interval", "0", "--max-ticks", "2"], fake.env);
    expect(watch.code).toBe(0);

    fake.update((s) => {
      s.failures = [];
    });
    expect(cw.run(["tick"], fake.env).code).toBe(0);
    expect(cw.ok(["journal", "issue-1"], fake.env)).toHaveLength(cw.entries().length);
  }, 60_000);
});
