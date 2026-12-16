import { afterEach, beforeEach, describe, expect, test, setDefaultTimeout } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Forge } from "../../src/adapters/forge.ts";
import { ClaudeHarness, hookSettings, PLUGIN_DIR, pluginSkills } from "../../src/adapters/harness-claude.ts";
import { LocalForge } from "../../src/adapters/forge-local.ts";
import { LocalRemote } from "../../src/adapters/remote-local.ts";
import type { Remote } from "../../src/adapters/remote.ts";
import type { Tracker } from "../../src/adapters/tracker.ts";
import { LocalTracker } from "../../src/adapters/tracker-local.ts";
import { statePaths } from "../../src/util/fs.ts";
import { git, revParse } from "../../src/util/git.ts";
import { makeTmp } from "../helpers/tmp.ts";
import { makeActionWorld as makeWorld, type ActionWorld as World } from "../helpers/git-repo.ts";
import { SPAWNING } from "../helpers/spawning.ts";

setDefaultTimeout(SPAWNING);

describe("local tracker (SPEC §3)", () => {
  let tmp: ReturnType<typeof makeTmp>;
  beforeEach(() => (tmp = makeTmp()));
  afterEach(() => tmp.cleanup());

  test("issues as files: write, read; the visible ones listed by number, malformed ones as errors", () => {
    const t = new LocalTracker(join(tmp.dir, "issues"));
    expect(t.list()).toEqual([]);
    t.write(2, { title: "Make it purple", labels: ["flaiwheel"] });
    t.write(5, { title: "Not flaiwheel's", labels: ["policy:story"], assignee: "you" });
    t.write(1, { title: "Add ok file", body: "Please.", labels: ["flaiwheel"], assignee: "you" });
    writeFileSync(join(tmp.dir, "issues", "3.json"), "{ nope");
    writeFileSync(join(tmp.dir, "issues", "4.json"), JSON.stringify({ title: "x", colour: "red" }));
    writeFileSync(join(tmp.dir, "issues", "notes.txt"), "ignored");
    const all = t.list();
    expect(all.map((r) => (r.ok ? r.issue.number : r.number))).toEqual([1, 2, 3, 4]);
    expect(all[0]).toEqual({ ok: true, issue: { number: 1, title: "Add ok file", body: "Please.", labels: ["flaiwheel"], assignee: "you", comments: [] } });
    expect(all[1]).toEqual({ ok: true, issue: { number: 2, title: "Make it purple", body: "", labels: ["flaiwheel"], assignee: null, comments: [] } });
    expect(t.read(5)).toMatchObject({ ok: true, issue: { number: 5 } });
    expect(all[2]).toMatchObject({ ok: false, number: 3, error: "not JSON" });
    expect(all[3]).toMatchObject({ ok: false, number: 4 });
    expect(t.read(9)).toBeUndefined();
    expect(() => t.get(3)).toThrow("issue #3 is malformed");
  });

  test("comments are appended with their author; the world adds a label once", () => {
    const t = new LocalTracker(join(tmp.dir, "issues"));
    t.write(1, { title: "Crash on start", comments: [{ author: "someone", text: "Happens on every start." }] });
    expect(t.comment(1, "Reproducible.\n", "flaiwheel")).toEqual({ author: "flaiwheel", text: "Reproducible.\n" });
    expect(t.get(1).comments).toEqual([
      { author: "someone", text: "Happens on every start." },
      { author: "flaiwheel", text: "Reproducible.\n" },
    ]);
    t.addLabel(1, "hotfix");
    t.addLabel(1, "hotfix");
    expect(t.get(1).labels).toEqual(["hotfix"]);
  });

  test("a closed issue is not on the list, but is still read by number", () => {
    const t = new LocalTracker(join(tmp.dir, "issues"));
    t.write(1, { title: "Add ok file", labels: ["flaiwheel", "policy:story"] });
    t.write(2, { title: "Other", labels: ["flaiwheel", "policy:story"] });
    t.close(1);
    expect(t.list().map((r) => (r.ok ? r.issue.number : r.number))).toEqual([2]);
    expect(t.whole()).toBe(true);
    expect(t.get(1)).toMatchObject({ title: "Add ok file", closed: true });
  });

  test("a comment is { author, text }: a bare string is malformed", () => {
    const t = new LocalTracker(join(tmp.dir, "issues"));
    t.write(1, { title: "x" });
    writeFileSync(t.path(1), JSON.stringify({ title: "x", comments: ["plain"] }));
    expect(t.read(1)).toMatchObject({ ok: false, number: 1 });
  });
});

describe("local forge (SPEC §13)", () => {
  let tmp: ReturnType<typeof makeTmp>;
  beforeEach(() => (tmp = makeTmp()));
  afterEach(() => tmp.cleanup());
  const pr = (issue: string, key: string) => ({ issue, branch: `story/${issue}`, base: "main", title: "t", body: "b", key });

  test("PRs as files in the state: open as drafts with the next number, find by issue and key", () => {
    const f = new LocalForge(tmp.dir);
    expect(f.list()).toEqual([]);
    f.open(pr("issue-9", "issue-9/pr/1"));
    expect(Bun.file(join(tmp.dir, "forge", "prs", "1.json")).size).toBeGreaterThan(0);
    f.close(1);
    expect(f.forIssue("issue-1")).toBeUndefined();
    const one = f.open(pr("issue-1", "issue-1/pr/1"));
    const two = f.open(pr("issue-2", "issue-2/pr/1"));
    expect([one.number, two.number]).toEqual([2, 3]);
    expect(one).toMatchObject({ state: "open", draft: true, labels: [], comments: [], keys: ["issue-1/pr/1"] });
    expect(f.read(2)).toEqual(one);
    expect(f.forIssue("issue-2")!.number).toBe(3);
    expect(f.byKey("issue-2/pr/1")!.number).toBe(3);
    f.addKey(2, "issue-1/pr/2");
    f.addKey(2, "issue-1/pr/2");
    expect(f.get(2).keys).toEqual(["issue-1/pr/1", "issue-1/pr/2"]);
  });

  test("ready flag, labels; the world merges, closes, comments (as someone, unless named) and resolves", () => {
    const f = new LocalForge(tmp.dir);
    f.open(pr("issue-1", "issue-1/pr/1"));
    expect(f.markReady(1, "issue-1/ready/1")).toMatchObject({ draft: false, keys: ["issue-1/pr/1", "issue-1/ready/1"] });
    // mark-ready's undo: back to draft, under its own key; and ready again
    expect(f.markDraft(1, "issue-1/ready/undo-1")).toMatchObject({ draft: true, keys: ["issue-1/pr/1", "issue-1/ready/1", "issue-1/ready/undo-1"] });
    expect(f.markDraft(1, "issue-1/ready/undo-1").keys).toHaveLength(3);
    expect(f.markReady(1, "issue-1/ready/2")).toMatchObject({ draft: false });
    f.addLabel(1, "flaiwheel");
    f.addLabel(1, "flaiwheel");
    expect(f.get(1).labels).toEqual(["flaiwheel"]);
    expect(f.comment(1, "please also check for a trailing newline")).toEqual({ id: "c1", author: "someone", text: "please also check for a trailing newline", resolved: false });
    expect(f.comment(1, "and another", "you")).toEqual({ id: "c2", author: "you", text: "and another", resolved: false });
    f.resolve(1, "c1");
    expect(f.get(1).comments.map((c) => [c.id, c.resolved])).toEqual([["c1", true], ["c2", false]]);
    expect(() => f.resolve(1, "c9")).toThrow("no comment c9");
    expect(f.merge(1).state).toBe("merged");
    expect(() => f.merge(1)).toThrow("PR #1 is merged");
    f.open(pr("issue-3", "issue-3/pr/1"));
    expect(f.close(2).state).toBe("closed");
  });

  test("CI results by head commit (C8): one per name and head, replaced; none for a PR without; no logs", () => {
    const f = new LocalForge(tmp.dir);
    expect(f.ci(1)).toEqual([]);
    f.open(pr("issue-1", "issue-1/pr/1"));
    expect(f.read(1)!.ci).toBeUndefined();
    expect(f.ci(1)).toEqual([]);
    const [a, b] = ["a".repeat(40), "b".repeat(40)];
    f.recordCi(1, { head: a, name: "e2e", state: "pending" });
    f.recordCi(1, { head: a, name: "lint", state: "passed" });
    f.recordCi(1, { head: a, name: "e2e", state: "failed", url: "https://ci/1" });
    f.recordCi(1, { head: b, name: "e2e", state: "passed" });
    expect(f.ci(1)).toEqual([
      { head: a, name: "lint", state: "passed" },
      { head: a, name: "e2e", state: "failed", url: "https://ci/1" },
      { head: b, name: "e2e", state: "passed" },
    ]);
    expect(new LocalForge(tmp.dir).ci(1)).toEqual(f.ci(1));
    expect(f.ciLog(1, f.ci(1)[0]!)).toBeUndefined();
    expect(() => f.recordCi(1, { head: a, name: "e2e", state: "green" as never })).toThrow();
  });

  test("a closed PR is found only when the issue has no other", () => {
    const f = new LocalForge(tmp.dir);
    f.open(pr("issue-1", "issue-1/pr/1"));
    f.close(1);
    expect(f.forIssue("issue-1")!.number).toBe(1);
    f.open(pr("issue-1", "issue-1/pr/2"));
    expect(f.forIssue("issue-1")!.number).toBe(2);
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

describe("the remote's round trips (live run 7, finding 1)", () => {
  let w: World;
  let wrap: ReturnType<typeof makeTmp>;
  let path: string | undefined;
  beforeEach(() => {
    w = makeWorld();
    // a git on PATH that logs each call, then runs the real git
    wrap = makeTmp();
    const real = Bun.which("git")!;
    writeFileSync(join(wrap.dir, "git"), `#!/bin/sh\necho "$*" >> "${join(wrap.dir, "calls.log")}"\nexec "${real}" "$@"\n`, { mode: 0o755 });
    path = process.env.PATH;
    process.env.PATH = `${wrap.dir}:${path}`;
  });
  afterEach(() => {
    process.env.PATH = path;
    wrap.cleanup();
    w.cleanup();
  });
  const calls = (verb: string) => {
    const log = join(wrap.dir, "calls.log");
    return existsSync(log) ? readFileSync(log, "utf8").split("\n").filter((l) => l.split(" ").includes(verb)).length : 0;
  };

  test("the base is read from the remote once per instance, and fetched only when it moved", () => {
    const moved = (() => {
      const other = join(w.root, "other");
      git(["clone", "-q", w.remoteDir, other], { cwd: w.root });
      writeFileSync(join(other, "moved.txt"), "x");
      git(["add", "-A"], { cwd: other });
      git(["commit", "-q", "-m", "moved"], { cwd: other });
      git(["push", "-q", "origin", "HEAD:refs/heads/main"], { cwd: other });
      return revParse(other, "HEAD");
    });
    const r = new LocalRemote(w.repo, "origin");
    const before = r.fetchBase("main");
    // the tracking ref is already at the remote's main: one ls-remote, no fetch
    expect([calls("ls-remote"), calls("fetch")]).toEqual([1, 0]);
    expect(r.fetchBase("main")).toBe(before);
    expect(r.fetchBase("main")).toBe(before);
    expect([calls("ls-remote"), calls("fetch")]).toEqual([1, 0]);
    // the base moves: this instance (one tick) keeps the base it read; the next one fetches the new base
    const sha = moved();
    expect(r.fetchBase("main")).toBe(before);
    const next = new LocalRemote(w.repo, "origin");
    expect(next.fetchBase("main")).toBe(sha);
    expect([calls("ls-remote"), calls("fetch")]).toEqual([2, 1]);
    expect(revParse(w.repo, "refs/remotes/origin/main")).toBe(sha);
  });
});

/** The registry pulls in every harness, so it is loaded only where it is tested. */
const repoAdapters = async (...a: Parameters<typeof import("../../src/adapters/registry.ts").repoAdapters>) =>
  (await import("../../src/adapters/registry.ts")).repoAdapters(...a);

describe("local adapters through the interfaces (src/adapters/registry.ts)", () => {
  let w: World;
  beforeEach(() => (w = makeWorld()));
  afterEach(() => w.cleanup());

  test("the registry's tracker reads and writes the same issue files as the local tracker", async () => {
    const t: Tracker = (await repoAdapters({ repo: w.repo, state: w.state }, w.ctx.config)).tracker;
    expect(t).toBeInstanceOf(LocalTracker);
    expect(t.list().map((r) => (r.ok ? r.issue.number : r.number))).toEqual([1]);
    expect(t.read(1)).toEqual({ ok: true, issue: w.tracker.get(1) });
    expect(t.read(2)).toBeUndefined();
    t.comment(1, "Noted.", "flaiwheel");
    expect(w.tracker.get(1)).toMatchObject({ labels: ["flaiwheel", "policy:actions"], comments: [{ author: "flaiwheel", text: "Noted." }] });
    expect(t.get(1)).toEqual(w.tracker.get(1));
    expect(() => t.get(9)).toThrow("no issue #9");
  });

  test("the registry's forge keeps PRs in the state, as the local forge reads them", async () => {
    const f: Forge = (await repoAdapters({ repo: w.repo, state: w.state }, w.ctx.config)).forge;
    expect(f).toBeInstanceOf(LocalForge);
    const pr = f.open({ issue: "issue-1", branch: "story/issue-1", base: "main", title: "t", body: "b", key: "issue-1/pr/1" });
    expect(pr).toMatchObject({ number: 1, state: "open", draft: true, keys: ["issue-1/pr/1"] });
    expect(f.forIssue("issue-1")).toEqual(pr);
    f.addKey(1, "issue-1/pr/2");
    f.markReady(1, "issue-1/ready/1");
    expect(f.comment(1, "nit").id).toBe("c1");
    f.resolve(1, "c1");
    expect(f.merge(1).state).toBe("merged");
    expect(f.read(1)).toEqual(w.forge.get(1));
    expect(w.forge.get(1)).toMatchObject({ draft: false, keys: ["issue-1/pr/1", "issue-1/pr/2", "issue-1/ready/1"], comments: [{ id: "c1", resolved: true }] });
    expect(f.read(2)).toBeUndefined();
  });

  test("the registry's remote pushes, fetches and reads the bare remote", async () => {
    const r: Remote = (await repoAdapters({ repo: w.repo, state: w.state }, w.ctx.config)).remote;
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
});

describe("claude harness files (SPEC §10.5, §10.6, §12 step 4)", () => {
  let tmp: ReturnType<typeof makeTmp>;
  beforeEach(() => (tmp = makeTmp()));
  afterEach(() => tmp.cleanup());

  test("prepare writes the run's hook settings (launch calls it before run.started)", () => {
    const h = new ClaudeHarness(undefined, "claude", "/nonexistent");
    const p = statePaths(tmp.dir).run("issue-1-r1");
    expect(existsSync(p.settings)).toBe(false);
    h.prepare({ run: "issue-1-r1", state: tmp.dir });
    expect(readFileSync(p.settings, "utf8")).toBe(`${hookSettings()}\n`);
  });

  test("the plugin's skills are its skills/ folders, sorted; a plugin without skills/ has none", () => {
    expect(pluginSkills()).toEqual(readdirSync(join(PLUGIN_DIR, "skills")).sort());
    mkdirSync(join(tmp.dir, "skills", "b-skill"), { recursive: true });
    mkdirSync(join(tmp.dir, "skills", "a-skill"));
    writeFileSync(join(tmp.dir, "skills", "README.md"), "not a skill");
    expect(pluginSkills(tmp.dir)).toEqual(["a-skill", "b-skill"]);
    expect(pluginSkills(join(tmp.dir, "none"))).toEqual([]);
  });
});
