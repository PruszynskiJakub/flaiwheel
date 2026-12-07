/**
 * The github forge (SPEC §8.2, rulings R10, R12) over the fake gh (test/helpers/fake-gh.ts): PRs opened as drafts with
 * the marker, keys and bodies rewritten keeping it, ready and back, the state GitHub gives, review threads as PR
 * comments, the world's side refused, reads cached per instance. Then the doors over it, as a tick crosses them.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { GithubForge, parseMarker, withMarker } from "../../src/adapters/forge-github.ts";
import { makeGh } from "../../src/adapters/gh.ts";
import type { Entry, EntryOf, Json } from "../../src/schema/index.ts";
import { IssueJournal, type DoorRequest, type DoorResult, type IssueContext } from "../../src/vocab/context.io.ts";
import { DOOR_EFFECTS } from "../../src/vocab/doors/index.io.ts";
import { readPrComments } from "../../src/vocab/observe/pr-comments-resolved.io.ts";
import { readPrMerged } from "../../src/vocab/observe/pr-merged.io.ts";
import { fakeGh, fakePr, type FakeGh } from "../helpers/fake-gh.ts";
import { makeDoorWorld, type DoorWorld } from "../helpers/git-repo.ts";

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
    expect(fake.calls().find((c) => c.args[1] === "list")!.args).toEqual([
      "pr", "list", "--repo", "you/home", "--head", "story/issue-1", "--state", "all", "--json", "number,title,body,state,isDraft,headRefName,baseRefName,labels", "--limit", "100",
    ]);
  });

  test("PR comments are review threads: id, first comment's author and text, resolved; conversation comments are not read", () => {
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
      { id: "PRRT_kwDOa1", author: "bob", text: "fix this", resolved: false },
      { id: "PRRT_kwDOa2", author: "ann", text: "nit", resolved: true },
    ]);
    const gql = fake.calls().find((c) => c.args[1] === "graphql")!.args;
    expect(gql).toContain("owner=you");
    expect(gql).toContain("name=home");
    expect(gql).toContain("number=3");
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
    expect(fake.calls().length - start).toBe(2); // pr list + the threads
    f.setBody(7, "new");
    expect(f.forIssue("issue-1")!.body).toBe("new");
    expect(f.read(7)!.body).toBe("new");
    expect(fake.calls().length - start).toBe(3); // + pr edit
    fake.update((s) => {
      s.prs[0]!.state = "MERGED";
    });
    expect(f.read(7)!.state).toBe("open"); // within the instance
    expect(forge().read(7)!.state).toBe("merged");
  });

  test("a gh failure surfaces as gh's error", () => {
    fake.update((s) => {
      s.failures.push({ match: "pr list", stderr: "HTTP 502: Bad Gateway" });
    });
    expect(() => forge().forIssue("issue-1")).toThrow("HTTP 502: Bad Gateway");
  });
});

// --- the doors over the github forge -------------------------------------------------------------------------

let w: DoorWorld;

/** The issue's context as a tick builds it: a fresh journal reader and a fresh github forge. */
function ctxNow(): IssueContext {
  return { ...w.ctx, forge: forge(), journal: new IssueJournal(w.ctx.paths, w.ctx.issue, w.ctx.journal.clock) };
}

function finish(ctx: IssueContext, req: DoorRequest, requested: Entry, out: DoorResult, replayed: boolean): EntryOf<"door.finished"> {
  const { door, goal, key } = req;
  return ctx.journal.append("runtime", {
    kind: "door.finished",
    cause: requested.seq,
    data: { door, goal, key, ok: out.ok, result: out.result as Json, replayed, versions: out.versions },
  }) as EntryOf<"door.finished">;
}

/** A crossing as the runtime makes it: requested, the lookup, else the effect (then `afterEffect`), finished. */
async function cross(req: DoorRequest, o: { afterEffect?: () => void; undo?: boolean } = {}): Promise<EntryOf<"door.finished">> {
  const ctx = ctxNow();
  const requested = ctx.journal.append("runtime", { kind: "door.requested", data: { door: req.door, goal: req.goal, key: req.key, params: req.params } });
  const fx = o.undo ? DOOR_EFFECTS[req.door]!.undo! : DOOR_EFFECTS[req.door]!;
  let out = await fx.lookup(ctx, req);
  if (!out) {
    out = await fx.effect(ctx, req);
    if (out.ok) o.afterEffect?.();
  }
  return finish(ctx, req, requested, out, false);
}

/** Finish every `door.requested` without a `door.finished`, in a new tick: the lookup first, else the effect. */
async function replay(): Promise<EntryOf<"door.finished">[]> {
  const ctx = ctxNow();
  const done = new Set(ctx.journal.entries.filter((e) => e.kind === "door.finished").map((e) => (e as EntryOf<"door.finished">).data.key));
  const out: EntryOf<"door.finished">[] = [];
  for (const e of [...ctx.journal.entries]) {
    if (e.kind !== "door.requested" || done.has(e.data.key)) continue;
    const req: DoorRequest = { door: e.data.door, goal: e.data.goal, key: e.data.key, params: e.data.params, versions: {} };
    const fx = /\/undo-[0-9]+$/.test(req.key) ? DOOR_EFFECTS[req.door]!.undo! : DOOR_EFFECTS[req.door]!;
    const r = (await fx.lookup(ctx, req)) ?? (await fx.effect(ctx, req));
    out.push(finish(ctx, req, e, r, true));
  }
  return out;
}

const openPr = (n: number): DoorRequest => ({ door: "open-pr", goal: "pr", key: `issue-1/pr/${n}`, params: {}, versions: {} });
const ready = (n: number): DoorRequest => ({ door: "mark-ready", goal: "ready", key: `issue-1/ready/${n}`, params: {}, versions: {} });
const undo = (n: number): DoorRequest => ({ door: "mark-ready", goal: "ready", key: `issue-1/ready/undo-${n}`, params: {}, versions: {} });

const crash = () => {
  throw new Error("killed after the effect");
};

describe("doors over the github forge (SPEC §8, §8.2)", () => {
  beforeEach(() => {
    fake = fakeGh();
    w = makeDoorWorld();
  });
  afterEach(() => w.cleanup());

  test("open-pr pushes and opens one draft PR on GitHub; after a rework it pushes and keeps the PR; then 'already at'", async () => {
    const tree = w.build({ "ok.txt": "ok\n" });
    const fin = await cross(openPr(1));
    expect(fin.data).toMatchObject({ ok: true, result: { summary: `PR #1 (draft) at ${tree}`, pr: 1, tree, opened: true } });
    expect(w.remote.tree("story/issue-1")).toBe(tree);
    const pr = fake.state().prs[0]!;
    expect(pr).toMatchObject({ number: 1, headRefName: "story/issue-1", baseRefName: "main", title: "Add ok file", isDraft: true });
    expect(pr.body).toBe("Closes #1.\n\nOpened by flaiwheel for issue-1.\n\n<!-- flaiwheel: issue=issue-1 keys=issue-1/pr/1 -->");

    const t2 = w.build({ "ok.txt": "ok\n", "b.txt": "b\n" }, "rework");
    const again = await cross(openPr(2));
    expect(again.data.result).toEqual({ summary: `pushed ${t2} to PR #1`, pr: 1, tree: t2 });
    const same = await cross(openPr(3));
    expect(same.data.result).toEqual({ summary: `PR #1 already at ${t2}`, pr: 1, tree: t2 });
    expect(fake.state().prs).toHaveLength(1);
    expect(forge().read(1)!.keys).toEqual(["issue-1/pr/1", "issue-1/pr/2"]);
  });

  test("open-pr replay after a crash between the effect and the journal: one PR, finished from what is on GitHub", async () => {
    w.build({ "ok.txt": "ok\n" });
    await expect(cross(openPr(1), { afterEffect: crash })).rejects.toThrow("killed");
    const [rep] = await replay();
    expect(rep!.data).toMatchObject({ key: "issue-1/pr/1", ok: true, replayed: true, result: { pr: 1, opened: true } });
    expect(fake.state().prs).toHaveLength(1);
  });

  test("mark-ready and its undo: gh pr ready, --undo; replays find the PR ready or a draft", async () => {
    w.build({ "ok.txt": "ok\n" });
    await cross(openPr(1));
    const fin = await cross(ready(1));
    expect(fin.data).toMatchObject({ ok: true, result: { summary: "PR #1 ready", pr: 1 } });
    expect(fake.state().prs[0]!.isDraft).toBe(false);
    // already ready: the lookup, no effect
    await cross(ready(2), { afterEffect: crash });
    const back = await cross(undo(1), { undo: true });
    expect(back.data).toMatchObject({ ok: true, result: { summary: "PR #1 back to draft" } });
    expect(fake.state().prs[0]!.isDraft).toBe(true);
    expect(forge().read(1)!.keys).toEqual(["issue-1/pr/1", "issue-1/ready/1", "issue-1/ready/undo-1"]);
    // a crash right after marking ready: the replay records it without marking again
    await expect(cross(ready(3), { afterEffect: crash })).rejects.toThrow("killed");
    const n = fake.calls().filter((c) => c.args[1] === "ready").length;
    const [rep] = await replay();
    expect(rep!.data).toMatchObject({ key: "issue-1/ready/3", ok: true, replayed: true });
    expect(fake.calls().filter((c) => c.args[1] === "ready").length).toBe(n);
  });

  test("mark-ready on a PR someone merged on GitHub fails; pr-merged observes the merge", async () => {
    w.build({ "ok.txt": "ok\n" });
    await cross(openPr(1));
    fake.update((s) => {
      s.prs[0]!.state = "MERGED";
    });
    const fin = await cross(ready(1));
    expect(fin.data).toMatchObject({ ok: false, result: { error: "PR #1 is merged" } });
    expect(readPrMerged(ctxNow())).toMatchObject({ key: "1", value: "merged" });
  });

  test("pr-comments-resolved observes unresolved review threads, and none once resolved on GitHub", async () => {
    w.build({ "ok.txt": "ok\n" });
    await cross(openPr(1));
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
});
