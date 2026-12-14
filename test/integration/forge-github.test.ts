/**
 * The github forge (SPEC §8.2, rulings R10, R12) over the fake gh (test/helpers/fake-gh.ts): PRs opened as drafts with
 * the marker, keys and bodies rewritten keeping it, ready and back, the state GitHub gives, review threads as PR
 * comments, the world's side refused, reads cached per instance. Then the actions over it, as a tick takes them.
 */
import { afterEach, beforeEach, describe, expect, test, setDefaultTimeout } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BRANCHES_PER_QUERY, GithubForge, parseMarker, withMarker } from "../../src/adapters/forge-github.ts";
import { makeGh } from "../../src/adapters/gh.ts";
import type { Entry, EntryOf, Json } from "../../src/schema/index.ts";
import { IssueJournal, type ActionRequest, type ActionResult, type IssueContext } from "../../src/vocab/context.io.ts";
import { ACTION_EFFECTS } from "../../src/vocab/actions/index.io.ts";
import { revParse } from "../../src/util/git.ts";
import { readPrCi } from "../../src/vocab/waits/pr-ci-passed.io.ts";
import { readPrComments } from "../../src/vocab/waits/pr-comments-resolved.io.ts";
import { readPrMerged } from "../../src/vocab/waits/pr-merged.io.ts";
import { fakeGh, fakePr, type FakeGh } from "../helpers/fake-gh.ts";
import { makeActionWorld, type ActionWorld } from "../helpers/git-repo.ts";
import { SPAWNING } from "../helpers/spawning.ts";

setDefaultTimeout(SPAWNING);

let fake: FakeGh;
afterEach(() => {
  // the marker tests make none
  (fake as FakeGh | undefined)?.cleanup();
  fake = undefined as unknown as FakeGh;
});

/** A new forge instance, as each tick builds one. */
const forge = () => new GithubForge("you/home", makeGh(fake.env));

const newPr = (over: Partial<Parameters<GithubForge["open"]>[0]> = {}) => ({
  issue: "issue-1",
  branch: "story/issue-1",
  base: "main",
  title: "Add ok file",
  body: "Closes #1.\n\nOpened by flaiwheel for issue-1.\n",
  key: "issue-1/pr/1",
  ...over,
});

describe("the marker", () => {
  test("round-trips the body exactly, with or without a trailing newline, or empty", () => {
    for (const body of ["", "x", "x\n", "a\n\n---\n\nb\n"]) {
      expect(parseMarker(withMarker(body, "issue-1", ["issue-1/pr/1", "issue-1/ready/1"]))).toEqual({ body, issue: "issue-1", keys: ["issue-1/pr/1", "issue-1/ready/1"] });
    }
    expect(withMarker("b", "issue-12", [])).toBe("b\n<!-- flaiwheel: issue=issue-12 keys= -->");
    expect(parseMarker("b\n<!-- flaiwheel: issue=issue-12 keys= -->")).toEqual({ body: "b", issue: "issue-12", keys: [] });
  });

  test("a body without a marker is all text; CRLF from GitHub's editor reads as LF", () => {
    expect(parseMarker("hand written")).toEqual({ body: "hand written", keys: [] });
    expect(parseMarker("a\r\nb\r\n<!-- flaiwheel: issue=issue-1 keys=k -->\r\n")).toEqual({ body: "a\nb", issue: "issue-1", keys: ["k"] });
  });

  test("refuses a value that would break it", () => {
    expect(() => withMarker("b", "issue-1", ["a,b"])).toThrow("can't go in the PR marker");
    expect(() => withMarker("b", "issue-1", ["a -->"])).toThrow("can't go in the PR marker");
  });
});

describe("github forge (SPEC §8.2)", () => {
  beforeEach(() => {
    fake = fakeGh({ nextNumber: 7 });
  });

  test("open: gh pr create --draft with the body and the marker; the PR comes back as GitHub has it", () => {
    const made = forge().open(newPr());
    expect(made).toEqual({
      number: 7,
      issue: "issue-1",
      branch: "story/issue-1",
      base: "main",
      title: "Add ok file",
      body: "Closes #1.\n\nOpened by flaiwheel for issue-1.\n",
      state: "open",
      draft: true,
      labels: [],
      comments: [],
      keys: ["issue-1/pr/1"],
    });
    const call = fake.calls().at(-1)!;
    expect(call.args).toEqual(["pr", "create", "--repo", "you/home", "--draft", "--head", "story/issue-1", "--base", "main", "--title", "Add ok file", "--body-file", "-"]);
    expect(fake.state().prs[0]!.body).toBe("Closes #1.\n\nOpened by flaiwheel for issue-1.\n\n<!-- flaiwheel: issue=issue-1 keys=issue-1/pr/1 -->");
    expect(fake.state().prs[0]!.isDraft).toBe(true);
    // a fresh instance reads the same PR from GitHub
    expect(forge().read(7)).toEqual(made);
    expect(forge().forIssue("issue-1")).toEqual(made);
  });

  test("keys, body, ready and back: each keeps the marker; the visible body is the text alone", () => {
    const f = forge();
    f.open(newPr({ body: "B1" }));
    expect(f.addKey(7, "issue-1/pr/2").keys).toEqual(["issue-1/pr/1", "issue-1/pr/2"]);
    expect(f.setBody(7, "B2").body).toBe("B2");
    expect(fake.state().prs[0]!.body).toBe("B2\n<!-- flaiwheel: issue=issue-1 keys=issue-1/pr/1,issue-1/pr/2 -->");
    expect(f.markReady(7, "issue-1/ready/1")).toMatchObject({ draft: false, keys: ["issue-1/pr/1", "issue-1/pr/2", "issue-1/ready/1"] });
    expect(fake.state().prs[0]!.isDraft).toBe(false);
    expect(f.markDraft(7, "issue-1/ready/undo-1")).toMatchObject({ draft: true });
    expect(fake.state().prs[0]!.isDraft).toBe(true);
    const seen = forge().read(7)!;
    expect(seen).toMatchObject({ body: "B2", draft: true, keys: ["issue-1/pr/1", "issue-1/pr/2", "issue-1/ready/1", "issue-1/ready/undo-1"] });
    expect(fake.state().prs[0]!.body).toBe("B2\n<!-- flaiwheel: issue=issue-1 keys=issue-1/pr/1,issue-1/pr/2,issue-1/ready/1,issue-1/ready/undo-1 -->");
  });

  test("writes that change nothing make no gh call", () => {
    const f = forge();
    f.open(newPr({ body: "B" }));
    const before = fake.calls().length;
    f.addKey(7, "issue-1/pr/1");
    f.setBody(7, "B");
    f.markDraft(7);
    expect(fake.calls().length).toBe(before);
  });

  test("the key goes on before the PR is marked ready (a replay can tell its own work)", () => {
    const f = forge();
    f.open(newPr());
    f.markReady(7, "issue-1/ready/1");
    const [edit, ready] = fake.calls().slice(-2).map((c) => c.args.slice(0, 2).join(" "));
    expect([edit, ready]).toEqual(["pr edit", "pr ready"]);
    expect(fake.calls().at(-1)!.args).toEqual(["pr", "ready", "7", "--repo", "you/home"]);
    f.markDraft(7);
    expect(fake.calls().at(-1)!.args).toEqual(["pr", "ready", "7", "--repo", "you/home", "--undo"]);
  });

  test("the state GitHub gives: OPEN, MERGED, CLOSED; a missing PR reads as none", () => {
    forge().open(newPr());
    fake.update((s) => {
      s.prs[0]!.state = "MERGED";
    });
    expect(forge().read(7)!.state).toBe("merged");
    fake.update((s) => {
      s.prs[0]!.state = "CLOSED";
    });
    expect(forge().read(7)!.state).toBe("closed");
    expect(forge().read(99)).toBeUndefined();
  });

  test("forIssue: by head branch story/<issue>, the newest not closed, else the newest", () => {
    fake.setState({
      ...fake.state(),
      prs: [
        fakePr(2, { headRefName: "story/issue-1", state: "CLOSED", body: "old\n<!-- flaiwheel: issue=issue-1 keys=issue-1/pr/1 -->" }),
        fakePr(3, { headRefName: "story/issue-1", state: "OPEN", body: "mine\n<!-- flaiwheel: issue=issue-1 keys=issue-1/pr/2 -->" }),
        fakePr(4, { headRefName: "story/issue-1", state: "CLOSED" }),
        fakePr(5, { headRefName: "story/issue-10", state: "OPEN" }),
      ],
    });
    expect(forge().forIssue("issue-1")).toMatchObject({ number: 3, issue: "issue-1", body: "mine", keys: ["issue-1/pr/2"] });
    fake.update((s) => {
      s.prs[1]!.state = "CLOSED";
    });
    // all closed: the newest; no marker: the issue from the branch
    expect(forge().forIssue("issue-1")).toMatchObject({ number: 4, issue: "issue-1", state: "closed", keys: [] });
    expect(forge().forIssue("issue-2")).toBeUndefined();
    // one GraphQL query a read, no listing
    expect(fake.calls().every((c) => c.args.slice(0, 2).join(" ") === "api graphql")).toBe(true);
  });

  test("forIssue: when the newest three are closed and there are more, the branch is listed in full", () => {
    fake.setState({
      ...fake.state(),
      prs: [
        fakePr(2, { headRefName: "story/issue-1", state: "OPEN" }),
        fakePr(3, { headRefName: "story/issue-1", state: "CLOSED" }),
        fakePr(4, { headRefName: "story/issue-1", state: "CLOSED" }),
        fakePr(5, { headRefName: "story/issue-1", state: "CLOSED" }),
      ],
    });
    expect(forge().forIssue("issue-1")).toMatchObject({ number: 2, state: "open" });
    expect(fake.calls().find((c) => c.args[1] === "list")!.args).toEqual([
      "pr", "list", "--repo", "you/home", "--head", "story/issue-1", "--state", "all", "--json", "number,title,body,state,isDraft,headRefName,baseRefName,labels", "--limit", "100",
    ]);
  });

  test("PR comments are review threads: id, first comment's author and text, resolved, later comments as replies; conversation comments are not read", () => {
    fake.setState({
      ...fake.state(),
      prs: [
        fakePr(3, {
          labels: ["bug"],
          threads: [
            { id: "PRRT_kwDOa1", isResolved: false, comments: [{ author: "bob", body: "fix this" }, { author: "you", body: "ok" }] },
            { id: "PRRT_kwDOa2", isResolved: true, comments: [{ author: "ann", body: "nit" }] },
          ],
          comments: [{ author: "bob", body: "looks good" }],
        }),
      ],
    });
    const pr = forge().read(3)!;
    expect(pr.labels).toEqual(["bug"]);
    expect(pr.comments).toEqual([
      { id: "PRRT_kwDOa1", author: "bob", text: "fix this", resolved: false, replies: [{ author: "you", text: "ok" }] },
      { id: "PRRT_kwDOa2", author: "ann", text: "nit", resolved: true },
    ]);
    const gql = fake.calls().find((c) => c.args[1] === "graphql")!.args;
    expect(gql).toContain("owner=you");
    expect(gql).toContain("name=home");
    expect(gql).toContain("number=3");
    expect(fake.calls()).toHaveLength(1); // the PR and its threads in one query
    // GitHub's Resolve button (the fake's mutation plays it), seen by the next tick's instance
    makeGh(fake.env).graphql("mutation($threadId: ID!) { resolveReviewThread(input: { threadId: $threadId }) { thread { id } } }", { threadId: "PRRT_kwDOa1" });
    expect(forge().read(3)!.comments.every((c) => c.resolved)).toBe(true);
  });

  test("the PR an instance opened is the issue's PR without asking GitHub's listing again", () => {
    const f = forge();
    expect(f.forIssue("issue-1")).toBeUndefined();
    const made = f.open(newPr());
    const lists = fake.calls().filter((c) => c.args.slice(0, 2).join(" ") === "pr list").length;
    expect(f.forIssue("issue-1")).toMatchObject({ number: made.number, draft: true, keys: ["issue-1/pr/1"] });
    expect(fake.calls().filter((c) => c.args.slice(0, 2).join(" ") === "pr list")).toHaveLength(lists);
  });

  test("review threads carry their position, outdated, and replies (ruling R15); outdated threads are still open", () => {
    fake.setState({
      ...fake.state(),
      prs: [
        fakePr(3, {
          threads: [
            { id: "PRRT_a", isResolved: false, path: "src/slug.ts", line: 14, originalLine: 12, comments: [{ author: "alice", body: "trim it" }, { author: "bob", body: "+1" }, { author: "alice", body: "and lower-case" }] },
            { id: "PRRT_b", isResolved: false, isOutdated: true, path: "src/slug.ts", line: null, originalLine: 9, comments: [{ author: "alice", body: "old line" }] },
            { id: "PRRT_c", isResolved: false, comments: [{ author: "dependabot[bot]", body: "  " }] },
          ],
        }),
      ],
    });
    expect(forge().read(3)!.comments).toEqual([
      { id: "PRRT_a", author: "alice", text: "trim it", resolved: false, path: "src/slug.ts", line: 14, replies: [{ author: "bob", text: "+1" }, { author: "alice", text: "and lower-case" }] },
      { id: "PRRT_b", author: "alice", text: "old line", resolved: false, path: "src/slug.ts", line: 9, outdated: true },
      { id: "PRRT_c", author: "dependabot[bot]", text: "(no text)", resolved: false },
    ]);
  });

  test("more than a page of review threads: the rest are paged from the cursor", () => {
    fake.setState({
      ...fake.state(),
      threadsPerPage: 2,
      prs: [fakePr(3, { threads: [1, 2, 3, 4, 5].map((i) => ({ id: `PRRT_${i}`, isResolved: i === 2, comments: [{ author: "bob", body: `t${i}` }] })) })],
    });
    expect(forge().forIssue("issue-3")!.comments.map((c) => c.id)).toEqual(["PRRT_1", "PRRT_2", "PRRT_3", "PRRT_4", "PRRT_5"]);
    expect(fake.calls()).toHaveLength(3); // the PR with two threads, then two more pages
  });

  test("batched reads: a tick over five open issues reads every PR in one gh call; closed issues are not read ahead", () => {
    const state = join(fake.dir, "state");
    mkdirSync(join(state, "journals"), { recursive: true });
    for (let i = 1; i <= 6; i++) {
      const closed = i === 6 ? `\n{"v":1,"seq":2,"kind":"issue.closed","data":{"reason":"merged"}}` : "";
      writeFileSync(join(state, "journals", `issue-${i}.jsonl`), `{"v":1,"seq":1,"kind":"observed"}${closed}\n`);
    }
    fake.setState({
      ...fake.state(),
      prs: [1, 2, 3, 4, 6].map((i) => fakePr(10 + i, { headRefName: `story/issue-${i}`, threads: [{ id: `PRRT_${i}`, isResolved: false, comments: [{ author: "bob", body: "x" }] }] })),
    });
    const f = new GithubForge("you/home", makeGh(fake.env), state);
    for (let i = 1; i <= 5; i++) {
      const pr = f.forIssue(`issue-${i}`);
      if (pr) expect(f.read(pr.number)).toBe(pr);
    }
    expect(f.forIssue("issue-5")).toBeUndefined();
    expect(fake.calls()).toHaveLength(1);
    const query = fake.calls()[0]!.args.find((a) => a.startsWith("query="))!;
    expect([...query.matchAll(/headRefName: "([^"]+)"/g)].map((m) => m[1])).toEqual(["story/issue-1", "story/issue-2", "story/issue-3", "story/issue-4", "story/issue-5"]);
    // a closed issue's PR is still read when asked: one more query
    expect(f.forIssue("issue-6")).toMatchObject({ number: 16 });
    expect(fake.calls()).toHaveLength(2);
    // a read by number first (flaiwheel status) reads ahead too
    const g = new GithubForge("you/home", makeGh(fake.env), state);
    expect(g.read(13)).toMatchObject({ issue: "issue-3", comments: [{ id: "PRRT_3" }] });
    for (let i = 1; i <= 5; i++) g.forIssue(`issue-${i}`);
    expect(fake.calls()).toHaveLength(3);
  });

  test("batched reads: 25 branches a query", () => {
    const state = join(fake.dir, "state");
    mkdirSync(join(state, "journals"), { recursive: true });
    for (let i = 1; i <= 30; i++) writeFileSync(join(state, "journals", `issue-${i}.jsonl`), "{}\n");
    new GithubForge("you/home", makeGh(fake.env), state).forIssue("issue-1");
    const counts = fake.calls().map((c) => [...c.args.find((a) => a.startsWith("query="))!.matchAll(/headRefName: "/g)].length);
    expect(counts).toEqual([BRANCHES_PER_QUERY, 30 - BRANCHES_PER_QUERY]);
  });

  test("merge, comment and resolve are the world's: they throw and call nothing", () => {
    forge().open(newPr());
    const before = fake.calls().length;
    const f = forge();
    expect(() => f.merge(7)).toThrow("merging is the world's on GitHub");
    expect(() => f.comment(7, "hi")).toThrow("the world's on GitHub");
    expect(() => f.resolve(7, "PRRT_x")).toThrow("the world's on GitHub");
    expect(fake.calls().length).toBe(before);
  });

  test("reads are cached per instance; its own writes are seen; a new instance reads GitHub again", () => {
    forge().open(newPr());
    const f = forge();
    const start = fake.calls().length;
    f.forIssue("issue-1");
    f.forIssue("issue-1");
    f.read(7);
    expect(fake.calls().length - start).toBe(1); // one query: the branch's PRs with their threads
    f.setBody(7, "new");
    expect(f.forIssue("issue-1")!.body).toBe("new");
    expect(f.read(7)!.body).toBe("new");
    expect(fake.calls().length - start).toBe(2); // + pr edit
    fake.update((s) => {
      s.prs[0]!.state = "MERGED";
    });
    expect(f.read(7)!.state).toBe("open"); // within the instance
    expect(forge().read(7)!.state).toBe("merged");
  });

  test("a gh failure surfaces as gh's error", () => {
    fake.update((s) => {
      s.failures.push({ match: "api graphql", stderr: "HTTP 502: Bad Gateway" });
    });
    expect(() => forge().forIssue("issue-1")).toThrow("HTTP 502: Bad Gateway");
  });
});

describe("github forge CI (SPEC §8.2 \"CI.\", ruling C5)", () => {
  const HEAD = "a".repeat(40);
  beforeEach(() => {
    fake = fakeGh();
  });

  test("the head commit's statusCheckRollup: check runs and commit statuses mapped to pending, passed, failed", () => {
    const url = (n: string) => `https://ci.example/${n}`;
    fake.setState({
      ...fake.state(),
      prs: [
        fakePr(1, {
          headOid: HEAD,
          ci: [
            { __typename: "CheckRun", name: "queued", status: "QUEUED", databaseId: 11, workflowRun: 1 },
            { __typename: "CheckRun", name: "running", status: "IN_PROGRESS", databaseId: 12, workflowRun: 1 },
            { __typename: "CheckRun", name: "waiting", status: "WAITING", databaseId: 13, workflowRun: 1 },
            ...["SUCCESS", "NEUTRAL", "SKIPPED"].map((c, i) => ({ __typename: "CheckRun" as const, name: `ok-${c}`, status: "COMPLETED", conclusion: c, databaseId: 20 + i, workflowRun: 1 })),
            ...["FAILURE", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE", "STALE"].map((c, i) => ({
              __typename: "CheckRun" as const,
              name: `bad-${c}`,
              status: "COMPLETED",
              conclusion: c,
              detailsUrl: url(c),
              databaseId: 30 + i,
              workflowRun: 2,
            })),
            // a check run of another app: no job, so no log
            { __typename: "CheckRun", name: "other-app", status: "COMPLETED", conclusion: "FAILURE", databaseId: 40, workflowRun: null },
            ...["SUCCESS", "PENDING", "EXPECTED", "FAILURE", "ERROR"].map((st) => ({ __typename: "StatusContext" as const, context: `status-${st}`, state: st, targetUrl: url(st) })),
          ],
        }),
      ],
    });
    const runs = forge().ci(1);
    const by = Object.fromEntries(runs.map((r) => [r.name, r]));
    expect(runs.every((r) => r.head === HEAD)).toBe(true);
    for (const n of ["queued", "running", "waiting", "status-PENDING", "status-EXPECTED"]) expect(by[n]!.state).toBe("pending");
    for (const n of ["ok-SUCCESS", "ok-NEUTRAL", "ok-SKIPPED", "status-SUCCESS"]) expect(by[n]!.state).toBe("passed");
    for (const n of ["bad-FAILURE", "bad-TIMED_OUT", "bad-CANCELLED", "bad-ACTION_REQUIRED", "bad-STARTUP_FAILURE", "bad-STALE", "other-app", "status-FAILURE", "status-ERROR"]) {
      expect(by[n]!.state).toBe("failed");
    }
    expect(by["bad-FAILURE"]).toEqual({ head: HEAD, name: "bad-FAILURE", state: "failed", url: url("FAILURE"), job: "30" });
    expect(by["other-app"]).toEqual({ head: HEAD, name: "other-app", state: "failed" });
    expect(by["status-ERROR"]).toEqual({ head: HEAD, name: "status-ERROR", state: "failed", url: url("ERROR") });
    expect(runs).toHaveLength(18);
  });

  test("no rollup, no commit, no PR: no runs", () => {
    fake.setState({ ...fake.state(), prs: [fakePr(1, { headOid: HEAD }), fakePr(2)] });
    const f = forge();
    expect(f.ci(1)).toEqual([]);
    expect(f.ci(2)).toEqual([]);
    expect(f.ci(9)).toEqual([]);
  });

  test("one gh call a tick: CI comes in the batched PR query; a PR opened by the instance has its CI read once", () => {
    const state = join(fake.dir, "state");
    mkdirSync(join(state, "journals"), { recursive: true });
    for (let i = 1; i <= 3; i++) writeFileSync(join(state, "journals", `issue-${i}.jsonl`), `{"v":1,"seq":1,"kind":"observed"}\n`);
    fake.setState({
      ...fake.state(),
      prs: [1, 2, 3].map((i) =>
        fakePr(10 + i, { headRefName: `story/issue-${i}`, headOid: HEAD, ci: [{ __typename: "CheckRun", name: "e2e", status: "COMPLETED", conclusion: i === 2 ? "FAILURE" : "SUCCESS", databaseId: i, workflowRun: 1 }] }),
      ),
    });
    const f = new GithubForge("you/home", makeGh(fake.env), state);
    for (let i = 1; i <= 3; i++) {
      const pr = f.forIssue(`issue-${i}`)!;
      expect(f.ci(pr.number)).toEqual([{ head: HEAD, name: "e2e", state: i === 2 ? "failed" : "passed", job: String(i) }]);
      expect(f.ci(pr.number)).toBe(f.ci(pr.number));
    }
    expect(fake.calls()).toHaveLength(1);
    // CI asked first, before any PR read: the same one read
    const g = new GithubForge("you/home", makeGh(fake.env), state);
    expect(g.ci(12)).toMatchObject([{ state: "failed" }]);
    for (let i = 1; i <= 3; i++) g.ci(g.forIssue(`issue-${i}`)!.number);
    expect(fake.calls()).toHaveLength(2);
    // a PR this instance opened: one query for its head's CI, then cached
    const h = forge();
    const made = h.open(newPr({ issue: "issue-4", branch: "story/issue-4", key: "issue-4/pr/1" }));
    fake.update((s) => {
      s.prs.find((p) => p.number === made.number)!.headOid = HEAD;
    });
    const before = fake.calls().length;
    expect(h.ci(made.number)).toEqual([]);
    h.ci(made.number);
    expect(fake.calls().length - before).toBe(1);
    expect(fake.calls().at(-1)!.args.find((a) => a.startsWith("query="))).toContain("statusCheckRollup");
  });

  test("ciLog: gh run view --job <id> --log-failed, the job's own log while its run is in progress; none without a job or when gh fails", () => {
    fake.setState({ ...fake.state(), jobLogs: { "30": "e2e\tRun tests\tFAIL x\n", "32": "lint\tFAIL y\n" }, runsInProgress: ["32"] });
    const f = forge();
    expect(f.ciLog(1, { head: HEAD, name: "e2e", state: "failed", job: "30" })).toBe("e2e\tRun tests\tFAIL x\n");
    expect(fake.calls().map((c) => c.args)).toEqual([["run", "view", "--repo", "you/home", "--job", "30", "--log-failed"]]);
    // fail fast: the first job failed while others still run, and --log-failed refuses until the whole run completes
    expect(f.ciLog(1, { head: HEAD, name: "lint", state: "failed", job: "32" })).toBe("lint\tFAIL y\n");
    expect(fake.calls().slice(1).map((c) => c.args)).toEqual([
      ["run", "view", "--repo", "you/home", "--job", "32", "--log-failed"],
      ["api", "repos/you/home/actions/jobs/32/logs"],
    ]);
    expect(f.ciLog(1, { head: HEAD, name: "lint", state: "failed", job: "31" })).toBeUndefined();
    expect(f.ciLog(1, { head: HEAD, name: "status", state: "failed" })).toBeUndefined();
    expect(fake.calls()).toHaveLength(5);
  });

  test("past 100 results the rollup is paged: a failure on a later page counts", () => {
    const ci = Array.from({ length: 130 }, (_, i) => ({
      __typename: "CheckRun" as const,
      name: `job-${i}`,
      status: "COMPLETED",
      conclusion: i === 119 ? "FAILURE" : "SUCCESS",
      databaseId: 1000 + i,
      workflowRun: 1,
    }));
    fake.setState({ ...fake.state(), ciPerPage: 50, prs: [fakePr(1, { headOid: HEAD, ci })] });
    const f = forge();
    const runs = f.ci(1);
    expect(runs).toHaveLength(130);
    expect(runs.filter((r) => r.state === "failed")).toEqual([{ head: HEAD, name: "job-119", state: "failed", job: "1119" }]);
    expect(f.ciHead(1)).toBe(HEAD);
    // the PR read, then two more pages
    expect(fake.calls()).toHaveLength(3);
  });

  test("a check run re-run at the same commit counts once, its newest attempt; other workflows and statuses stay", () => {
    fake.setState({
      ...fake.state(),
      prs: [
        fakePr(1, {
          headOid: HEAD,
          ci: [
            { __typename: "CheckRun", name: "e2e", status: "COMPLETED", conclusion: "FAILURE", databaseId: 50, workflowRun: 5 },
            { __typename: "CheckRun", name: "lint", status: "COMPLETED", conclusion: "CANCELLED", databaseId: 51, workflowRun: 5 },
            { __typename: "CheckRun", name: "e2e", status: "COMPLETED", conclusion: "SUCCESS", databaseId: 60, workflowRun: 5 },
            { __typename: "CheckRun", name: "lint", status: "IN_PROGRESS", databaseId: 61, workflowRun: 5 },
            { __typename: "CheckRun", name: "e2e", status: "COMPLETED", conclusion: "FAILURE", databaseId: 55, workflowRun: 6, workflow: "nightly" },
            { __typename: "StatusContext", context: "deploy", state: "SUCCESS" },
          ],
        }),
      ],
    });
    expect(forge().ci(1)).toEqual([
      { head: HEAD, name: "e2e", state: "passed", job: "60" },
      { head: HEAD, name: "lint", state: "pending", job: "61" },
      { head: HEAD, name: "e2e", state: "failed", job: "55" },
      { head: HEAD, name: "deploy", state: "passed" },
    ]);
  });
});

// --- the actions over the github forge -------------------------------------------------------------------------

let w: ActionWorld;

/** The issue's context as a tick builds it: a fresh journal reader and a fresh github forge. */
function ctxNow(): IssueContext {
  return { ...w.ctx, forge: forge(), journal: new IssueJournal(w.ctx.paths, w.ctx.issue, w.ctx.journal.clock) };
}

function finish(ctx: IssueContext, req: ActionRequest, requested: Entry, out: ActionResult, replayed: boolean): EntryOf<"action.finished"> {
  const { action, goal, key } = req;
  return ctx.journal.append("runtime", {
    kind: "action.finished",
    cause: requested.seq,
    data: { action, goal, key, ok: out.ok, result: out.result as Json, replayed, versions: out.versions },
  }) as EntryOf<"action.finished">;
}

/** Taking an action as the runtime does it: requested, the lookup, else the effect (then `afterEffect`), finished. */
async function take(req: ActionRequest, o: { afterEffect?: () => void; undo?: boolean } = {}): Promise<EntryOf<"action.finished">> {
  const ctx = ctxNow();
  const requested = ctx.journal.append("runtime", { kind: "action.requested", data: { action: req.action, goal: req.goal, key: req.key, params: req.params } });
  const fx = o.undo ? ACTION_EFFECTS[req.action]!.undo! : ACTION_EFFECTS[req.action]!;
  let out = await fx.lookup(ctx, req);
  if (!out) {
    out = await fx.effect(ctx, req);
    if (out.ok) o.afterEffect?.();
  }
  return finish(ctx, req, requested, out, false);
}

/** Finish every `action.requested` without a `action.finished`, in a new tick: the lookup first, else the effect. */
async function replay(): Promise<EntryOf<"action.finished">[]> {
  const ctx = ctxNow();
  const done = new Set(ctx.journal.entries.filter((e) => e.kind === "action.finished").map((e) => (e as EntryOf<"action.finished">).data.key));
  const out: EntryOf<"action.finished">[] = [];
  for (const e of [...ctx.journal.entries]) {
    if (e.kind !== "action.requested" || done.has(e.data.key)) continue;
    const req: ActionRequest = { action: e.data.action, goal: e.data.goal, key: e.data.key, params: e.data.params, versions: {} };
    const fx = /\/undo-[0-9]+$/.test(req.key) ? ACTION_EFFECTS[req.action]!.undo! : ACTION_EFFECTS[req.action]!;
    const r = (await fx.lookup(ctx, req)) ?? (await fx.effect(ctx, req));
    out.push(finish(ctx, req, e, r, true));
  }
  return out;
}

const openPr = (n: number): ActionRequest => ({ action: "open-pr", goal: "pr", key: `issue-1/pr/${n}`, params: {}, versions: {} });
const ready = (n: number): ActionRequest => ({ action: "mark-ready", goal: "ready", key: `issue-1/ready/${n}`, params: {}, versions: {} });
const undo = (n: number): ActionRequest => ({ action: "mark-ready", goal: "ready", key: `issue-1/ready/undo-${n}`, params: {}, versions: {} });

const crash = () => {
  throw new Error("killed after the effect");
};

describe("actions over the github forge (SPEC §8, §8.2)", () => {
  beforeEach(() => {
    fake = fakeGh();
    w = makeActionWorld();
  });
  afterEach(() => w.cleanup());

  test("open-pr pushes and opens one draft PR on GitHub; after a rework it pushes and keeps the PR; then 'already at'", async () => {
    const tree = w.build({ "ok.txt": "ok\n" });
    const fin = await take(openPr(1));
    expect(fin.data).toMatchObject({ ok: true, result: { summary: `PR #1 (draft) at ${tree}`, pr: 1, tree, opened: true } });
    expect(w.remote.tree("story/issue-1")).toBe(tree);
    const pr = fake.state().prs[0]!;
    expect(pr).toMatchObject({ number: 1, headRefName: "story/issue-1", baseRefName: "main", title: "Add ok file", isDraft: true });
    expect(pr.body).toBe("Closes #1.\n\nOpened by flaiwheel for issue-1.\n\n<!-- flaiwheel: issue=issue-1 keys=issue-1/pr/1 -->");

    const t2 = w.build({ "ok.txt": "ok\n", "b.txt": "b\n" }, "rework");
    const again = await take(openPr(2));
    expect(again.data.result).toEqual({ summary: `pushed ${t2} to PR #1`, pr: 1, tree: t2 });
    const same = await take(openPr(3));
    expect(same.data.result).toEqual({ summary: `PR #1 already at ${t2}`, pr: 1, tree: t2 });
    expect(fake.state().prs).toHaveLength(1);
    expect(forge().read(1)!.keys).toEqual(["issue-1/pr/1", "issue-1/pr/2"]);
  });

  test("open-pr replay after a crash between the effect and the journal: one PR, finished from what is on GitHub", async () => {
    w.build({ "ok.txt": "ok\n" });
    await expect(take(openPr(1), { afterEffect: crash })).rejects.toThrow("killed");
    const [rep] = await replay();
    expect(rep!.data).toMatchObject({ key: "issue-1/pr/1", ok: true, replayed: true, result: { pr: 1, opened: true } });
    expect(fake.state().prs).toHaveLength(1);
  });

  test("mark-ready and its undo: gh pr ready, --undo; replays find the PR ready or a draft", async () => {
    w.build({ "ok.txt": "ok\n" });
    await take(openPr(1));
    const fin = await take(ready(1));
    expect(fin.data).toMatchObject({ ok: true, result: { summary: "PR #1 ready", pr: 1 } });
    expect(fake.state().prs[0]!.isDraft).toBe(false);
    // already ready: the lookup, no effect
    await take(ready(2), { afterEffect: crash });
    const back = await take(undo(1), { undo: true });
    expect(back.data).toMatchObject({ ok: true, result: { summary: "PR #1 back to draft" } });
    expect(fake.state().prs[0]!.isDraft).toBe(true);
    expect(forge().read(1)!.keys).toEqual(["issue-1/pr/1", "issue-1/ready/1", "issue-1/ready/undo-1"]);
    // a crash right after marking ready: the replay records it without marking again
    await expect(take(ready(3), { afterEffect: crash })).rejects.toThrow("killed");
    const n = fake.calls().filter((c) => c.args[1] === "ready").length;
    const [rep] = await replay();
    expect(rep!.data).toMatchObject({ key: "issue-1/ready/3", ok: true, replayed: true });
    expect(fake.calls().filter((c) => c.args[1] === "ready").length).toBe(n);
  });

  test("mark-ready on a PR someone merged on GitHub fails; pr-merged observes the merge", async () => {
    w.build({ "ok.txt": "ok\n" });
    await take(openPr(1));
    fake.update((s) => {
      s.prs[0]!.state = "MERGED";
    });
    const fin = await take(ready(1));
    expect(fin.data).toMatchObject({ ok: false, result: { error: "PR #1 is merged" } });
    expect(readPrMerged(ctxNow())).toMatchObject({ key: "1", value: "merged" });
  });

  test("pr-comments-resolved observes unresolved review threads, and none once resolved on GitHub", async () => {
    w.build({ "ok.txt": "ok\n" });
    await take(openPr(1));
    fake.update((s) => {
      s.prs[0]!.threads.push({ id: "PRRT_kwDOa1", isResolved: false, comments: [{ author: "bob", body: "rename it" }] });
      s.prs[0]!.comments.push({ author: "bob", body: "conversation, not read" });
    });
    expect(readPrComments(ctxNow())).toMatchObject({ key: "1", value: { open: ["PRRT_kwDOa1"] } });
    fake.update((s) => {
      s.prs[0]!.threads[0]!.isResolved = true;
    });
    expect(readPrComments(ctxNow())).toMatchObject({ key: "1", value: { open: [] } });
  });

  test("pr-ci-passed observes GitHub's CI at the PR's head; a failed Actions job's log is read once into the state", async () => {
    w.build({ "ok.txt": "ok\n" });
    await take(openPr(1));
    const head = revParse(w.ctx.repo, "refs/heads/story/issue-1");
    const old = "b".repeat(40);
    fake.update((s) => {
      s.prs[0]!.headOid = head;
      s.prs[0]!.ci = [
        { __typename: "CheckRun", name: "unit", status: "COMPLETED", conclusion: "SUCCESS", databaseId: 7, workflowRun: 3 },
        { __typename: "CheckRun", name: "e2e", status: "COMPLETED", conclusion: "FAILURE", detailsUrl: "https://ci.example/e2e", databaseId: 8, workflowRun: 3 },
      ];
      s.jobLogs = { "8": "e2e\tRun\tboom\n" };
    });
    const first = readPrCi(ctxNow())!;
    const log = w.ctx.paths.ciLog("issue-1", 1, head, "e2e");
    expect(first).toEqual({
      name: "pr-ci",
      key: "1",
      value: { head, runs: [{ name: "e2e", state: "failed", url: "https://ci.example/e2e", log }, { name: "unit", state: "passed" }] },
    });
    expect(readFileSync(log, "utf8")).toBe("e2e\tRun\tboom\n");
    expect(readPrCi(ctxNow())).toEqual(first);
    expect(fake.calls().filter((c) => c.args[0] === "run")).toHaveLength(1);
    // the PR's head moved on GitHub (a suggestion committed there): its CI is read at that head, not the local branch's
    fake.update((s) => {
      s.prs[0]!.headOid = old;
      s.prs[0]!.ci = [{ __typename: "CheckRun", name: "e2e", status: "IN_PROGRESS", databaseId: 9, workflowRun: 4 }];
    });
    expect(readPrCi(ctxNow())).toMatchObject({ value: { head: old, runs: [{ name: "e2e", state: "pending" }] } });
    expect(existsSync(log)).toBe(true);
  });
});
