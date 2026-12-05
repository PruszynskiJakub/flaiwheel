import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Forge } from "../../src/adapters/forge.ts";
import { LocalForge } from "../../src/adapters/forge-local.ts";
import { repoAdapters } from "../../src/adapters/registry.ts";
import type { Remote } from "../../src/adapters/remote.ts";
import type { Tracker } from "../../src/adapters/tracker.ts";
import { LocalTracker } from "../../src/adapters/tracker-local.ts";
import { openRuntime, subjectContext } from "../../src/runtime/repo.ts";
import { git, revParse } from "../../src/util/git.ts";
import { makeTmp } from "../helpers/tmp.ts";
import { makeWorld, type World } from "../helpers/world.ts";

describe("local tracker (SPEC §3)", () => {
  let tmp: ReturnType<typeof makeTmp>;
  beforeEach(() => (tmp = makeTmp()));
  afterEach(() => tmp.cleanup());

  test("issues as files: write, read, list by number; malformed ones are listed as errors", () => {
    const t = new LocalTracker(join(tmp.dir, "issues"));
    expect(t.list()).toEqual([]);
    t.write(2, { title: "Make it purple", labels: [] });
    t.write(1, { title: "Add ok file", body: "Please.", labels: ["flaiwheel"], assignee: "you" });
    writeFileSync(join(tmp.dir, "issues", "3.json"), "{ nope");
    writeFileSync(join(tmp.dir, "issues", "4.json"), JSON.stringify({ title: "x", colour: "red" }));
    writeFileSync(join(tmp.dir, "issues", "notes.txt"), "ignored");
    const all = t.list();
    expect(all.map((r) => (r.ok ? r.issue.number : r.number))).toEqual([1, 2, 3, 4]);
    expect(all[0]).toEqual({ ok: true, issue: { number: 1, title: "Add ok file", body: "Please.", labels: ["flaiwheel"], assignee: "you", comments: [] } });
    expect(all[1]).toEqual({ ok: true, issue: { number: 2, title: "Make it purple", body: "", labels: [], assignee: null, comments: [] } });
    expect(all[2]).toMatchObject({ ok: false, number: 3, error: "not JSON" });
    expect(all[3]).toMatchObject({ ok: false, number: 4 });
    expect(t.read(9)).toBeUndefined();
    expect(() => t.get(3)).toThrow("issue #3 is malformed");
  });

  test("labels are added once; comments appended", () => {
    const t = new LocalTracker(join(tmp.dir, "issues"));
    t.write(1, { title: "Crash on start" });
    t.addLabel(1, "triage:accept");
    t.addLabel(1, "triage:accept");
    t.addComment(1, "Reproducible.");
    expect(t.get(1)).toMatchObject({ labels: ["triage:accept"], comments: ["Reproducible."] });
  });
});

describe("local forge (SPEC §13)", () => {
  let tmp: ReturnType<typeof makeTmp>;
  beforeEach(() => (tmp = makeTmp()));
  afterEach(() => tmp.cleanup());
  const pr = (subject: string, key: string) => ({ subject, branch: `story/${subject}`, base: "main", title: "t", body: "b", key });

  test("PRs as files in the home: open as drafts with the next number, find by subject and key", () => {
    const f = new LocalForge(tmp.dir);
    expect(f.list()).toEqual([]);
    expect(f.forSubject("issue-1")).toBeUndefined();
    const one = f.open(pr("issue-1", "issue-1/pr/1"));
    const two = f.open(pr("issue-2", "issue-2/pr/1"));
    expect([one.number, two.number]).toEqual([1, 2]);
    expect(one).toMatchObject({ state: "open", draft: true, labels: [], comments: [], keys: ["issue-1/pr/1"] });
    expect(f.read(1)).toEqual(one);
    expect(f.forSubject("issue-2")!.number).toBe(2);
    expect(f.byKey("issue-2/pr/1")!.number).toBe(2);
    f.addKey(1, "issue-1/pr/2");
    f.addKey(1, "issue-1/pr/2");
    expect(f.get(1).keys).toEqual(["issue-1/pr/1", "issue-1/pr/2"]);
  });

  test("ready flag, labels; the world merges, closes, comments and resolves", () => {
    const f = new LocalForge(tmp.dir);
    f.open(pr("issue-1", "issue-1/pr/1"));
    expect(f.markReady(1, "issue-1/ready/1")).toMatchObject({ draft: false, keys: ["issue-1/pr/1", "issue-1/ready/1"] });
    f.addLabel(1, "flaiwheel");
    f.addLabel(1, "flaiwheel");
    expect(f.get(1).labels).toEqual(["flaiwheel"]);
    expect(f.comment(1, "please also check for a trailing newline")).toEqual({ id: "c1", text: "please also check for a trailing newline", resolved: false });
    expect(f.comment(1, "and another").id).toBe("c2");
    f.resolve(1, "c1");
    expect(f.get(1).comments.map((c) => [c.id, c.resolved])).toEqual([["c1", true], ["c2", false]]);
    expect(() => f.resolve(1, "c9")).toThrow("no comment c9");
    expect(f.merge(1).state).toBe("merged");
    expect(() => f.merge(1)).toThrow("PR #1 is merged");
    f.open(pr("issue-3", "issue-3/pr/1"));
    expect(f.close(2).state).toBe("closed");
  });

  test("a closed PR is found only when the subject has no other", () => {
    const f = new LocalForge(tmp.dir);
    f.open(pr("issue-1", "issue-1/pr/1"));
    f.close(1);
    expect(f.forSubject("issue-1")!.number).toBe(1);
    f.open(pr("issue-1", "issue-1/pr/2"));
    expect(f.forSubject("issue-1")!.number).toBe(2);
  });
});

describe("local remote (SPEC §3)", () => {
  let w: World;
  beforeEach(() => (w = makeWorld()));
  afterEach(() => w.cleanup());

  test("push a branch (never forced), read its head and tree, fetch the base", () => {
    expect(w.remote.url()).toBe(w.remoteDir);
    expect(w.remote.head("story/issue-1")).toBeUndefined();
    expect(w.remote.tree("story/issue-1")).toBeUndefined();
    const tree = w.build({ "ok.txt": "ok\n" });
    w.remote.push("story/issue-1");
    expect(w.remote.head("story/issue-1")).toBe(w.branchHead());
    expect(w.remote.tree("story/issue-1")).toBe(tree);
    expect(w.remote.fetchBase("main")).toBe(revParse(w.repo, "main"));
    expect(() => w.remote.fetchBase("nope")).toThrow("has no branch nope");
  });

  test("a non-fast-forward push is refused", () => {
    w.build({ "ok.txt": "ok\n" });
    w.remote.push("story/issue-1");
    git(["reset", "-q", "--hard", "HEAD~1"], { cwd: w.worktree() });
    w.build({ "ok.txt": "other\n" });
    expect(() => w.remote.push("story/issue-1")).toThrow();
  });

  test("the world commits on the base", () => {
    const before = w.remote.head("main")!;
    const sha = w.remote.commitOnBase("main", { "other.txt": "x" }, "base moves");
    expect(w.remote.head("main")).toBe(sha);
    expect(sha).not.toBe(before);
    expect(w.remote.fetchBase("main")).toBe(sha);
    expect(w.remote.contains(sha, before)).toBe(true);
    expect(w.remote.contains(before, sha)).toBe(false);
  });
});

describe("local adapters through the interfaces (src/adapters/registry.ts)", () => {
  let w: World;
  beforeEach(() => (w = makeWorld()));
  afterEach(() => w.cleanup());

  test("the registry's tracker reads and writes the same issue files as the local tracker", () => {
    const t: Tracker = repoAdapters({ repo: w.repo, home: w.home }, w.ctx.config).tracker;
    expect(t).toBeInstanceOf(LocalTracker);
    expect(t.list().map((r) => (r.ok ? r.issue.number : r.number))).toEqual([1]);
    expect(t.read(1)).toEqual({ ok: true, issue: w.tracker.get(1) });
    expect(t.read(2)).toBeUndefined();
    t.addComment(1, "Noted.");
    t.addLabel(1, "triage:accept");
    t.addLabel(1, "triage:accept");
    expect(w.tracker.get(1)).toMatchObject({ labels: ["flaiwheel", "triage:accept"], comments: ["Noted."] });
    expect(t.get(1)).toEqual(w.tracker.get(1));
    expect(() => t.get(9)).toThrow("no issue #9");
  });

  test("the registry's forge keeps PRs in the home, as the local forge reads them", () => {
    const f: Forge = repoAdapters({ repo: w.repo, home: w.home }, w.ctx.config).forge;
    expect(f).toBeInstanceOf(LocalForge);
    const pr = f.open({ subject: "issue-1", branch: "story/issue-1", base: "main", title: "t", body: "b", key: "issue-1/pr/1" });
    expect(pr).toMatchObject({ number: 1, state: "open", draft: true, keys: ["issue-1/pr/1"] });
    expect(f.forSubject("issue-1")).toEqual(pr);
    f.addKey(1, "issue-1/pr/2");
    f.markReady(1, "issue-1/ready/1");
    expect(f.comment(1, "nit").id).toBe("c1");
    f.resolve(1, "c1");
    expect(f.merge(1, "issue-1/landed/1").state).toBe("merged");
    expect(f.read(1)).toEqual(w.forge.get(1));
    expect(w.forge.get(1)).toMatchObject({ draft: false, keys: ["issue-1/pr/1", "issue-1/pr/2", "issue-1/ready/1", "issue-1/landed/1"], comments: [{ id: "c1", resolved: true }] });
    expect(f.read(2)).toBeUndefined();
  });

  test("the registry's remote pushes, fetches and reads the bare remote", () => {
    const r: Remote = repoAdapters({ repo: w.repo, home: w.home }, w.ctx.config).remote;
    expect(r.trackingRef("main")).toBe("refs/remotes/origin/main");
    expect(r.head("story/issue-1")).toBeUndefined();
    expect(r.fetch("story/issue-1")).toBeUndefined();
    w.build({ "ok.txt": "ok\n" });
    const head = w.branchHead();
    r.pushCommit(head, "story/issue-1");
    expect(r.head("story/issue-1")).toBe(head);
    expect(r.fetch("story/issue-1")).toBe(head);
    const before = r.fetchBase("main");
    const sha = r.commitOnBase("main", { "other.txt": "x" }, "base moves");
    expect(r.fetchBase("main")).toBe(sha);
    expect(r.contains(sha, before)).toBe(true);
    expect(r.contains(before, sha)).toBe(false);
  });

  test("a runtime carries its adapters, built once, and a subject context shares them", () => {
    const rt = openRuntime({ FLAIWHEEL_REPO: w.repo, FLAIWHEEL_HOME: w.home }, w.repo);
    expect(rt.tracker).toBeInstanceOf(LocalTracker);
    expect(rt.forge).toBeInstanceOf(LocalForge);
    expect(rt.tracker.read(1)).toEqual({ ok: true, issue: w.tracker.get(1) });
    expect(rt.remote.head("main")).toBe(revParse(w.repo, "main"));
    const ctx = subjectContext(rt, "issue-1");
    expect([ctx.tracker, ctx.forge, ctx.remote]).toEqual([rt.tracker, rt.forge, rt.remote]);
    expect(ctx.tracker).toBe(rt.tracker);
    expect(ctx.forge).toBe(rt.forge);
    expect(ctx.remote).toBe(rt.remote);
  });
});
