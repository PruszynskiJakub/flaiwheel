/**
 * The github tracker (SPEC §3, §8.2, rulings R10, R11) over the fake gh (test/helpers/fake-gh.ts; never the real
 * GitHub API): only open issues assigned to the owner are listed, never a PR; `read` reads any issue by number;
 * malformed data is an error value, never fatal; reads are cached per instance and the instance's own comment drops
 * them; the comment action posts through `gh issue comment` and its replay finds the comment.
 */
import { afterEach, beforeEach, describe, expect, test, setDefaultTimeout } from "bun:test";
import { makeGh, type Gh } from "../../src/adapters/gh.ts";
import { trackerOf } from "../../src/adapters/registry.ts";
import { GithubTracker } from "../../src/adapters/tracker-github.ts";
import type { ActionRequest, IssueContext } from "../../src/vocab/context.io.ts";
import { commentEffect } from "../../src/vocab/actions/comment.io.ts";
import { fakeGh, fakeIssue, type FakeGh } from "../helpers/fake-gh.ts";
import { makeActionWorld } from "../helpers/git-repo.ts";
import { SPAWNING } from "../helpers/spawning.ts";

setDefaultTimeout(SPAWNING);

let fake: FakeGh;
let t: GithubTracker;

beforeEach(() => {
  fake = fakeGh({
    issues: [
      fakeIssue(1, { title: "Mine", body: "Do it.", assignees: ["bob", "you"], labels: ["flaiwheel", "bug"], comments: [{ author: "bob", body: "hi" }] }),
      fakeIssue(2, { title: "Not mine", assignees: ["bob"] }),
      fakeIssue(3, { title: "Closed", labels: ["flaiwheel"], assignees: ["you"], state: "CLOSED" }),
      fakeIssue(4, { title: "Nobody's", labels: ["flaiwheel"] }),
      fakeIssue(5, { title: "A PR", labels: ["flaiwheel"], assignees: ["you"], pullRequest: true }),
      fakeIssue(6, { title: "Also mine", labels: ["flaiwheel", "policy:story"], assignees: ["you"] }),
    ],
  });
  t = new GithubTracker("you/home", makeGh(fake.env), "you");
});
afterEach(() => fake.cleanup());

const ghCalls = (sub: string) => fake.calls().filter((c) => c.args.slice(0, 2).join(" ") === sub);

describe("github tracker: list", () => {
  test("only the visible issues, by number, whoever they are assigned to; PRs, closed and unlabelled issues left out", () => {
    const list = t.list();
    expect(list.map((r) => (r.ok ? r.issue.number : -1))).toEqual([1, 4, 6]);
    expect(list[0]).toEqual({
      ok: true,
      issue: { number: 1, title: "Mine", body: "Do it.", labels: ["flaiwheel", "bug"], assignee: "you", comments: [{ author: "bob", text: "hi" }] },
    });
    const call = ghCalls("issue list")[0]!.args;
    expect(call).toEqual(["issue", "list", "--repo", "you/home", "--label", "flaiwheel", "--state", "open", "--limit", "1000", "--json", "number,title,body,labels,assignees,comments,url"]);
  });

  test("more than gh's default 30 issues are all listed", () => {
    fake.update((s) => {
      s.issues = Array.from({ length: 45 }, (_, i) => fakeIssue(i + 1, { labels: ["flaiwheel"], assignees: ["you"] }));
    });
    expect(t.list()).toHaveLength(45);
  });

  test("a malformed issue is an error value naming where it is, and the rest are read", () => {
    fake.update((s) => {
      s.issues.push(fakeIssue(7, { title: "", labels: ["flaiwheel"], assignees: ["you"] }), fakeIssue(8, { title: "Bad label", labels: ["flaiwheel", ""], assignees: ["you"] }));
    });
    const list = t.list();
    expect(list.map((r) => (r.ok ? `ok ${r.issue.number}` : `bad ${r.number} ${r.file}`))).toEqual(["ok 1", "ok 4", "ok 6", "bad 7 you/home#7", "bad 8 you/home#8"]);
    for (const r of list) if (!r.ok) expect(r.error).not.toBe("");
  });

  test("unexpected shapes from gh are error values, never fatal; a comment by a deleted account is `ghost`'s", () => {
    const canned: unknown[] = [
      { number: 9, title: "No labels key", body: null, assignees: [{ login: "you" }], comments: [{ author: null, body: "gone" }], url: "https://github.com/you/home/issues/9" },
      { number: 10, title: 42, labels: [], assignees: [], comments: [] },
      { title: "No number" },
      "not an object",
      { number: 11, title: "A PR after all", url: "https://github.com/you/home/pull/11" },
    ];
    const gh: Gh = { bin: "stub", run: () => "", json: <T>() => canned as T, graphql: <T>() => ({}) as T };
    const list = new GithubTracker("you/home", gh, "you").list();
    expect(list).toHaveLength(4);
    expect(list.filter((r) => !r.ok).map((r) => (r.ok ? 0 : r.number))).toEqual([0, 0, 10]);
    expect(list.find((r) => r.ok)).toEqual({ ok: true, issue: { number: 9, title: "No labels key", body: "", labels: [], assignee: "you", comments: [{ author: "ghost", text: "gone" }] } });
  });

  test("gh's own failure throws its message (a tick's note), not a list", () => {
    fake.update((s) => s.failures.push({ match: "issue list", stderr: "HTTP 401: Bad credentials" }));
    expect(() => t.list()).toThrow(/gh issue list failed \(1\): HTTP 401: Bad credentials/);
  });
});

describe("github tracker: a whole list (an issue that left the list)", () => {
  test("a successful list is whole: an issue closed or unlabelled since is missing from it", () => {
    expect(t.whole()).toBe(false); // before any list
    t.list();
    expect(t.whole()).toBe(true);
    fake.update((s) => {
      s.issues.find((i) => i.number === 1)!.state = "CLOSED";
      s.issues.find((i) => i.number === 4)!.labels = [];
      s.issues.find((i) => i.number === 6)!.labels = ["policy:story"];
    });
    const next = new GithubTracker("you/home", makeGh(fake.env), "you");
    expect(next.list()).toEqual([]);
    expect(next.whole()).toBe(true);
  });

  test("gh's failure: no list, not whole (nothing is taken as gone)", () => {
    fake.update((s) => s.failures.push({ match: "issue list", stderr: "HTTP 502: Bad gateway" }));
    expect(() => t.list()).toThrow(/HTTP 502/);
    expect(t.whole()).toBe(false);
  });

  test("a list at the limit may be cut short: not whole", () => {
    fake.update((s) => {
      s.issues = Array.from({ length: 1000 }, (_, i) => fakeIssue(i + 1, { labels: ["flaiwheel"], assignees: ["you"] }));
    });
    expect(t.list()).toHaveLength(1000);
    expect(t.whole()).toBe(false);
  });

  test("an entry with no number can't say which issue it is: not whole; a malformed entry with its number is", () => {
    const stub = (canned: unknown[]): GithubTracker =>
      new GithubTracker("you/home", { bin: "stub", run: () => "", json: <T>() => canned as T, graphql: <T>() => ({}) as T }, "you");
    const noNumber = stub([{ title: "No number" }]);
    noNumber.list();
    expect(noNumber.whole()).toBe(false);
    const numbered = stub([{ number: 10, title: 42 }]);
    expect(numbered.list()).toMatchObject([{ ok: false, number: 10 }]);
    expect(numbered.whole()).toBe(true);
  });
});

describe("github tracker: read and get", () => {
  test("any issue by number: closed, someone else's, nobody's; assignee the owner when among them, else the first", () => {
    expect(t.get(2)).toMatchObject({ number: 2, title: "Not mine", assignee: "bob" });
    expect(t.get(3)).toMatchObject({ number: 3, title: "Closed", assignee: "you" });
    expect(t.get(4)).toMatchObject({ number: 4, assignee: null });
    expect(t.get(1).assignee).toBe("you");
  });

  test("a known issue unassigned on GitHub stays on the list, with its new assignee (observe sees the change)", () => {
    expect(t.get(6).assignee).toBe("you");
    fake.update((s) => (s.issues.find((i) => i.number === 6)!.assignees = []));
    const next = new GithubTracker("you/home", makeGh(fake.env), "you");
    expect(next.list().map((r) => (r.ok ? r.issue.number : 0))).toEqual([1, 4, 6]);
    expect(next.get(6).assignee).toBeNull();
  });

  test("no such issue, or a PR's number: undefined; get throws", () => {
    expect(t.read(99)).toBeUndefined();
    expect(t.read(5)).toBeUndefined();
    expect(() => t.get(99)).toThrow("no issue #99 in you/home");
  });

  test("a malformed issue read alone is an error value; get throws", () => {
    fake.update((s) => s.issues.push(fakeIssue(7, { title: "" })));
    expect(t.read(7)).toMatchObject({ ok: false, number: 7, file: "you/home#7" });
    expect(() => t.get(7)).toThrow(/issue #7 is malformed/);
  });

  test("other gh failures throw rather than read as no issue", () => {
    fake.update((s) => s.failures.push({ match: "issue view", stderr: "error connecting to api.github.com" }));
    expect(() => t.read(1)).toThrow(/error connecting/);
  });

  test("reads are cached per instance: a listed issue costs no view, a viewed one a single call", () => {
    t.list();
    t.read(1);
    t.get(6);
    expect(ghCalls("issue view")).toHaveLength(0);
    t.read(2);
    t.read(2);
    t.read(99);
    t.read(99);
    expect(ghCalls("issue view")).toHaveLength(2);
    t.list();
    expect(ghCalls("issue list")).toHaveLength(1);
  });
});

describe("github tracker: comment (SPEC §8.2)", () => {
  test("posts through gh issue comment with the text on stdin, as the gh login; then reads it back", () => {
    fake.update((s) => (s.user = "flaiwheel-bot"));
    t.list();
    expect(t.comment(1, "Noted.\n", "flaiwheel")).toEqual({ author: "flaiwheel-bot", text: "Noted.\n" });
    expect(ghCalls("issue comment").at(-1)).toEqual({ args: ["issue", "comment", "1", "--repo", "you/home", "--body-file", "-"], input: "Noted.\n" });
    expect(t.get(1).comments.at(-1)).toEqual({ author: "flaiwheel-bot", text: "Noted.\n" });
    expect(t.list()[0]).toMatchObject({ ok: true, issue: { comments: [{ author: "bob" }, { author: "flaiwheel-bot" }] } });
    t.comment(1, "Again.", "flaiwheel");
    expect(ghCalls("api user")).toHaveLength(1);
  });

  test("text typed on GitHub's web editor (CRLF) reads with LF line ends", () => {
    fake.update((s) => {
      s.issues[0]!.body = "line 1\r\nline 2";
      s.issues[0]!.comments.push({ author: "bob", body: "a\r\nb\r\n" });
    });
    const issue = t.get(1);
    expect(issue.body).toBe("line 1\nline 2");
    expect(issue.comments.at(-1)).toEqual({ author: "bob", text: "a\nb\n" });
  });

  test("a failed post throws gh's message and posts nothing", () => {
    fake.update((s) => s.failures.push({ match: "issue comment", stderr: "GraphQL: Could not add comment (addComment)" }));
    expect(() => t.comment(1, "x", "flaiwheel")).toThrow(/Could not add comment/);
    expect(fake.state().issues[0]!.comments).toHaveLength(1);
  });

  test("the registry builds it from repo.yaml with the site's env", () => {
    const built = trackerOf({ repo: "/nowhere", state: "/nowhere", env: fake.env }, { tracker: { kind: "github", repo: "you/home" }, owner: "you" });
    expect(built).toBeInstanceOf(GithubTracker);
    expect(built.list().map((r) => (r.ok ? r.issue.number : 0))).toEqual([1, 4, 6]);
  });

  test("the comment action end to end: posts comment.md once, and the replay finds it on GitHub", async () => {
    const w = makeActionWorld({ title: "Crash on start", labels: [] });
    try {
      fake.update((s) => (s.issues[0]!.comments = []));
      const ctx: IssueContext = { ...w.ctx, tracker: new GithubTracker("you/home", makeGh(fake.env), "you") };
      const TEXT = "Thanks: I can reproduce the crash on start.\n";
      w.deliver("answer", "issue-1-r1", "comment.md", TEXT);
      const req: ActionRequest = { action: "comment", goal: "comment", key: "issue-1/comment/1", params: {}, versions: {} };
      expect(await commentEffect.lookup(ctx, req)).toBeUndefined();
      expect(await commentEffect.effect(ctx, req)).toEqual({ ok: true, result: { summary: "1 comment", issue: 1 }, versions: {} });
      // a crash after posting: the next tick's fresh adapter finds the comment, so nothing is posted twice
      const again: IssueContext = { ...ctx, tracker: new GithubTracker("you/home", makeGh(fake.env), "you") };
      expect(await commentEffect.lookup(again, req)).toEqual({ ok: true, result: { summary: "1 comment", issue: 1 }, versions: {} });
      expect(fake.state().issues[0]!.comments).toEqual([{ author: "you", body: TEXT }]);
      expect(ghCalls("issue comment")).toHaveLength(1);
      // GitHub keeping it without the trailing newline, or with CRLF line ends: still found
      fake.update((s) => (s.issues[0]!.comments[0]!.body = TEXT.trimEnd().replace(/\n/g, "\r\n")));
      const trimmed: IssueContext = { ...ctx, tracker: new GithubTracker("you/home", makeGh(fake.env), "you") };
      expect(await commentEffect.lookup(trimmed, req)).toEqual({ ok: true, result: { summary: "1 comment", issue: 1 }, versions: {} });
    } finally {
      w.cleanup();
    }
  });
});
