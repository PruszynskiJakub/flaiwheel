/**
 * Fan-out experiment, chunk 3 (fanout-goals §2): the split and merge-into-parent doors over real git, a real bare
 * remote and real journals, with crash replay through `FLAIWHEEL_FAULT=<door>.after_effect` in a child process.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readJournal } from "../../src/journal/index.ts";
import type { SubjectContext } from "../../src/runtime/context.ts";
import { crossDoor, replayDoors } from "../../src/runtime/doors.ts";
import type { DoorRequest } from "../../src/runtime/effects.ts";
import { subjectContext } from "../../src/runtime/repo.ts";
import type { EntryOf, Json } from "../../src/schema/index.ts";
import { fixedClock } from "../../src/util/clock.ts";
import { git, gitRaw, revParse } from "../../src/util/git.ts";
import { ensureWorktree } from "../../src/util/worktree.ts";
import type { SliceRow } from "../../src/vocab/triggers/child-of.ts";
import { makeChild, makeWorld, type World } from "../helpers/world.ts";

let w: World;
beforeEach(() => (w = makeWorld({ policy: "epic", title: "Big thing", files: { "shared.txt": "base\n" } })));
afterEach(() => w.cleanup());

const clock = fixedClock("2026-12-04T10:00:00.000Z");
const row = (id: string, depends_on: string[] = [], replaces?: string): SliceRow => ({ id, title: id.toUpperCase(), depends_on, ...(replaces ? { replaces } : {}) });

function writeSlices(slices: SliceRow[]): void {
  const dir = w.ctx.paths.subjectDir("issue-1");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "slices.json"), JSON.stringify({ slices }, null, 2));
}

const ctxOf = (subject: string): SubjectContext => subjectContext({ ...w.ctx, clock }, subject);

const splitReq = (n = 1): DoorRequest => ({ door: "split", goal: "split", key: `issue-1/split/${n}`, params: { child: "slice" }, versions: {} });
const landReq = (child: string): DoorRequest => ({ door: "merge-into-parent", goal: "landed", key: `${child}/landed/1`, params: {}, versions: {} });

/**
 * Cross a door in a child process with `FLAIWHEEL_FAULT` set, as a tick would: the hook kills the process (exit 137)
 * right after the effect, before `door.finished`.
 */
function crossWithFault(subject: string, req: DoorRequest): number {
  const src = join(import.meta.dir, "..", "..", "src");
  const script = `
    import { crossDoor, faultHook } from ${JSON.stringify(join(src, "runtime", "doors.ts"))};
    import { subjectContext } from ${JSON.stringify(join(src, "runtime", "repo.ts"))};
    import { homePaths } from ${JSON.stringify(join(src, "util", "fs.ts"))};
    import { fixedClock } from ${JSON.stringify(join(src, "util", "clock.ts"))};
    import { repoAdapters } from ${JSON.stringify(join(src, "adapters", "registry.ts"))};
    const config = ${JSON.stringify(w.ctx.config)};
    const adapters = repoAdapters({ repo: ${JSON.stringify(w.repo)}, home: ${JSON.stringify(w.home)} }, config);
    const ctx = subjectContext({ repo: ${JSON.stringify(w.repo)}, paths: homePaths(${JSON.stringify(w.home)}), config, ...adapters, clock: fixedClock("2026-12-04T10:00:00.000Z") }, ${JSON.stringify(subject)});
    crossDoor(ctx, ${JSON.stringify(req)}, { afterEffect: faultHook(process.env) });
  `;
  const r = Bun.spawnSync(["bun", "-e", script], { env: { ...process.env, FLAIWHEEL_FAULT: `${req.door}.after_effect` }, stdout: "pipe", stderr: "pipe" });
  return r.exitCode;
}

const finishedOf = (subject: string) => readJournal(w.ctx.paths, subject).filter((e): e is EntryOf<"door.finished"> => e.kind === "door.finished");
const mainHead = () => revParse(w.repo, "refs/remotes/origin/main");
const localHead = (branch: string) => revParse(w.repo, `refs/heads/${branch}`);
const merges = (cwd: string, ref: string) => Number(git(["rev-list", "--merges", "--count", ref], { cwd }));

describe("split", () => {
  test("split creates issue-1-s1 and issue-1-s2 journals with relation then subject.started, pushes story/issue-1 first", () => {
    const table = [row("s1"), row("s2", ["s1"])];
    writeSlices(table);
    const [, fin] = crossDoor(w.ctx, splitReq());
    expect(fin.data.ok).toBe(true);
    expect(fin.data.result).toEqual({ summary: "children: s1, s2", table: table as unknown as Json, made: ["s1", "s2"] });

    // the parent's branch, at the base head, locally (in the epic's worktree) and on the remote
    expect(localHead("story/issue-1")).toBe(mainHead());
    expect(w.remote.head("story/issue-1")).toBe(mainHead());
    expect(existsSync(w.ctx.paths.worktree("issue-1"))).toBe(true);

    for (const r of table) {
      const entries = readJournal(w.ctx.paths, `issue-1-${r.id}`);
      expect(entries.map((e) => [e.kind, e.author])).toEqual([
        ["observed", "world"],
        ["subject.started", "runtime"],
      ]);
      const [rel, started] = entries;
      expect(rel!.kind === "observed" && rel!.data).toEqual({
        sensor: "child-of",
        key: "issue-1",
        value: { parent: "issue-1", slice: r, table, key: "issue-1/split/1" } as unknown as Json,
      });
      if (started!.kind !== "subject.started") throw new Error("no start");
      expect(started!.data).toMatchObject({ policy: "slice", issue: 1, title: `Big thing / ${r.id.toUpperCase()}`, owner: "you" });
      expect(started!.data.graph.starts).toEqual({ "child-of": { parent: "epic" } });
      expect(started!.data.graph.done).toEqual(["landed"]);
      expect(ctxOf(`issue-1-${r.id}`).config.base).toBe("story/issue-1");
    }
  });

  test("the parent's branch goes first: a remote that refuses the push leaves no child", () => {
    writeSlices([row("s1")]);
    const hook = join(w.remoteDir, "hooks", "pre-receive");
    writeFileSync(hook, "#!/bin/sh\nexit 1\n");
    chmodSync(hook, 0o755);
    const [, fin] = crossDoor(w.ctx, splitReq());
    expect(fin.data.ok).toBe(false);
    expect(existsSync(w.ctx.paths.journal("issue-1-s1"))).toBe(false);
  });

  test("no slices.json fails the door and makes nothing", () => {
    const [, fin] = crossDoor(w.ctx, splitReq());
    expect(fin.data.ok).toBe(false);
    expect(fin.data.result).toMatchObject({ error: "no slices.json in issue-1's folder" });
  });

  test("split replay after FLAIWHEEL_FAULT=split.after_effect: no duplicate child, door.finished made [s1,s2]", () => {
    writeSlices([row("s1"), row("s2", ["s1"])]);
    expect(crossWithFault("issue-1", splitReq())).toBe(137);
    const ctx = w.reopen();
    expect(ctx.journal.entries.at(-1)!.kind).toBe("door.requested");
    expect(readJournal(w.ctx.paths, "issue-1-s1")).toHaveLength(2);
    const [fin] = replayDoors(ctx);
    expect(fin!.data).toMatchObject({ ok: true, replayed: true, key: "issue-1/split/1" });
    expect(fin!.data.result).toMatchObject({ made: ["s1", "s2"] });
    for (const id of ["s1", "s2"]) expect(readJournal(w.ctx.paths, `issue-1-${id}`)).toHaveLength(2);
    expect(finishedOf("issue-1")).toHaveLength(1);
  });

  test("second split with s2b replaces s2 makes only s2b", () => {
    writeSlices([row("s1"), row("s2", ["s1"])]);
    crossDoor(w.ctx, splitReq(1));
    const s2 = readJournal(w.ctx.paths, "issue-1-s2");
    const table = [row("s1"), row("s2", ["s1"]), row("s2b", ["s1"], "s2")];
    writeSlices(table);
    const [, fin] = crossDoor(w.reopen(), splitReq(2));
    expect(fin.data.ok).toBe(true);
    expect(fin.data.result).toMatchObject({ made: ["s2b"], summary: "children: s2b" });
    expect(readJournal(w.ctx.paths, "issue-1-s2")).toEqual(s2);
    const rel = readJournal(w.ctx.paths, "issue-1-s2b")[0]!;
    expect(rel.kind === "observed" && (rel.data.value as { slice: SliceRow }).slice).toEqual(row("s2b", ["s1"], "s2"));
  });
});

describe("merge-into-parent", () => {
  /** split [s1, s2], then on each child's branch commit `files` and push it, and open its PR into story/issue-1. */
  function children(files: Record<string, Record<string, string>>, table: SliceRow[] = Object.keys(files).map((id) => row(id))): Record<string, SubjectContext> {
    writeSlices(table);
    expect(crossDoor(w.ctx, splitReq())[1].data.ok).toBe(true);
    const out: Record<string, SubjectContext> = {};
    for (const [id, fs] of Object.entries(files)) {
      const subject = `issue-1-${id}`;
      const branch = `story/${subject}`;
      const wt = ensureWorktree(w.repo, w.ctx.paths.worktree(subject), branch, "refs/remotes/origin/story/issue-1");
      for (const [p, c] of Object.entries(fs)) writeFileSync(join(wt, p), c);
      git(["add", "-A"], { cwd: wt });
      git(["commit", "-q", "-m", `work ${id}`], { cwd: wt });
      w.remote.push(branch);
      w.forge.open({ subject, branch, base: "story/issue-1", title: `Big thing / ${id}`, body: "", key: `${subject}/pr/1` });
      out[id] = ctxOf(subject);
    }
    return out;
  }

  test("merge-into-parent: --no-ff merge commit on local and remote story/issue-1, PR merged, result names slice", () => {
    const { s1 } = children({ s1: { "a.txt": "a\n" } });
    const before = localHead("story/issue-1");
    const childHead = localHead("story/issue-1-s1");
    const [, fin] = crossDoor(s1!, landReq("issue-1-s1"));
    expect(fin.data.ok).toBe(true);
    const merge = localHead("story/issue-1");
    expect(w.remote.head("story/issue-1")).toBe(merge);
    expect(git(["rev-list", "--parents", "-n", "1", merge], { cwd: w.repo }).split(" ").slice(1)).toEqual([before, childHead]);
    expect(git(["log", "-1", "--format=%s", merge], { cwd: w.repo })).toBe("Merge slice s1 (S1) into story/issue-1");
    expect(fin.data.result).toMatchObject({ slice: "s1", standsFor: [], merge, pr: 1, parent: "issue-1" });
    expect(w.forge.forSubject("issue-1-s1")!.state).toBe("merged");
    expect(w.forge.forSubject("issue-1-s1")!.keys).toContain("issue-1-s1/landed/1");
  });

  test("standsFor is the transitive replaces chain", () => {
    const table = [row("s1"), row("s2", [], "s1"), row("s3", [], "s2")];
    writeSlices(table);
    crossDoor(w.ctx, splitReq());
    const s3 = makeChildCommit("s3");
    const [, fin] = crossDoor(s3, landReq("issue-1-s3"));
    expect(fin.data.result).toMatchObject({ slice: "s3", standsFor: ["s2", "s1"] });
  });

  /** A commit on an existing child's branch, pushed, and its PR. */
  function makeChildCommit(id: string): SubjectContext {
    const subject = `issue-1-${id}`;
    const wt = ensureWorktree(w.repo, w.ctx.paths.worktree(subject), `story/${subject}`, "refs/remotes/origin/story/issue-1");
    writeFileSync(join(wt, `${id}.txt`), `${id}\n`);
    git(["add", "-A"], { cwd: wt });
    git(["commit", "-q", "-m", `work ${id}`], { cwd: wt });
    w.remote.push(`story/${subject}`);
    w.forge.open({ subject, branch: `story/${subject}`, base: "story/issue-1", title: id, body: "", key: `${subject}/pr/1` });
    return ctxOf(subject);
  }

  test("merge-into-parent conflict: aborts, door fails naming shared.txt, story/issue-1 unchanged locally and remotely", () => {
    const { s1, s2 } = children({ s1: { "shared.txt": "one\n" }, s2: { "shared.txt": "two\n" } });
    expect(crossDoor(s1!, landReq("issue-1-s1"))[1].data.ok).toBe(true);
    const after = localHead("story/issue-1");
    const [, fin] = crossDoor(s2!, landReq("issue-1-s2"));
    expect(fin.data.ok).toBe(false);
    expect(fin.data.result).toMatchObject({ error: "merge conflict: shared.txt", conflicts: ["shared.txt"] });
    expect(localHead("story/issue-1")).toBe(after);
    expect(w.remote.head("story/issue-1")).toBe(after);
    const wt = w.ctx.paths.worktree("issue-1");
    expect(gitRaw(["rev-parse", "-q", "--verify", "MERGE_HEAD"], { cwd: wt }).code).not.toBe(0);
    expect(git(["status", "--porcelain"], { cwd: wt })).toBe("");
    expect(w.forge.forSubject("issue-1-s2")!.state).toBe("open");
  });

  test("merge-into-parent replay after FLAIWHEEL_FAULT=merge-into-parent.after_effect: exactly one merge commit (git rev-list --merges count 1)", () => {
    children({ s1: { "a.txt": "a\n" } });
    expect(crossWithFault("issue-1-s1", landReq("issue-1-s1"))).toBe(137);
    const s1 = ctxOf("issue-1-s1");
    expect(s1.journal.entries.at(-1)!.kind).toBe("door.requested");
    const [fin] = replayDoors(s1);
    expect(fin!.data).toMatchObject({ ok: true, replayed: true });
    expect(fin!.data.result).toMatchObject({ slice: "s1", merge: localHead("story/issue-1") });
    expect(merges(w.repo, "story/issue-1")).toBe(1);
    expect(merges(w.remoteDir, "story/issue-1")).toBe(1);
    expect(w.forge.forSubject("issue-1-s1")!.state).toBe("merged");
  });

  /** Refuse every push to the remote until the returned function is called. */
  function refusePushes(): () => void {
    const hook = join(w.remoteDir, "hooks", "pre-receive");
    writeFileSync(hook, "#!/bin/sh\nexit 1\n");
    chmodSync(hook, 0o755);
    return () => rmSync(hook);
  }

  /** What the door does before its push, by hand: the --no-ff merge of the child's head in the parent's worktree. */
  function mergeByHand(id: string): string {
    const wt = w.ctx.paths.worktree("issue-1");
    git(["merge", "-q", "--no-ff", "-m", `Merge slice ${id} (${id.toUpperCase()}) into story/issue-1`, localHead(`story/issue-1-${id}`)], { cwd: wt });
    return revParse(wt, "HEAD");
  }

  const landKey = (child: string, n: number): DoorRequest => ({ ...landReq(child), key: `${child}/landed/${n}` });

  test("a refused push after the local merge: the retry (landed/2) drops the unpushed merge and lands, one merge on the remote", () => {
    const { s1 } = children({ s1: { "a.txt": "a\n" } });
    const base = w.remote.head("story/issue-1");
    const allow = refusePushes();
    expect(crossDoor(s1!, landReq("issue-1-s1"))[1].data.ok).toBe(false);
    expect(localHead("story/issue-1")).not.toBe(base); // the local merge happened
    expect(w.remote.head("story/issue-1")).toBe(base);
    expect(w.forge.forSubject("issue-1-s1")!.state).toBe("open");
    allow();
    const [, fin] = crossDoor(ctxOf("issue-1-s1"), landKey("issue-1-s1", 2));
    expect(fin.data.ok).toBe(true);
    expect(w.remote.head("story/issue-1")).toBe(localHead("story/issue-1"));
    expect(merges(w.remoteDir, "story/issue-1")).toBe(1);
    expect(merges(w.repo, "story/issue-1")).toBe(1);
    expect(w.forge.forSubject("issue-1-s1")!.state).toBe("merged");
  });

  test("a sibling's unpushed merge doesn't block a crossing: s2 lands, then s1's retry lands on top", () => {
    const { s1, s2 } = children({ s1: { "a.txt": "a\n" }, s2: { "b.txt": "b\n" } });
    const allow = refusePushes();
    expect(crossDoor(s1!, landReq("issue-1-s1"))[1].data.ok).toBe(false);
    allow();
    const [, fin2] = crossDoor(s2!, landReq("issue-1-s2"));
    expect(fin2.data.ok).toBe(true);
    expect(merges(w.remoteDir, "story/issue-1")).toBe(1);
    const [, fin1] = crossDoor(ctxOf("issue-1-s1"), landKey("issue-1-s1", 2));
    expect(fin1.data.ok).toBe(true);
    expect(merges(w.remoteDir, "story/issue-1")).toBe(2);
    expect(w.remote.head("story/issue-1")).toBe(localHead("story/issue-1"));
    for (const id of ["s1", "s2"]) expect(w.forge.forSubject(`issue-1-${id}`)!.state).toBe("merged");
  });

  test("a crash between merge and push (merged by hand, never pushed): the crossing merges once and pushes", () => {
    const { s1 } = children({ s1: { "a.txt": "a\n" } });
    mergeByHand("s1");
    const [, fin] = crossDoor(s1!, landReq("issue-1-s1"));
    expect(fin.data.ok).toBe(true);
    expect(merges(w.remoteDir, "story/issue-1")).toBe(1);
    expect(w.remote.head("story/issue-1")).toBe(localHead("story/issue-1"));
  });

  test("a crash between push and PR (merged and pushed by hand, PR open): the effect finds that merge and doesn't merge again", () => {
    const { s1 } = children({ s1: { "a.txt": "a\n" } });
    const merge = mergeByHand("s1");
    w.remote.push("story/issue-1");
    expect(w.forge.forSubject("issue-1-s1")!.state).toBe("open");
    const [, fin] = crossDoor(s1!, landReq("issue-1-s1"));
    expect(fin.data.ok).toBe(true);
    expect(fin.data.result).toMatchObject({ merge, slice: "s1" });
    expect(w.remote.head("story/issue-1")).toBe(merge);
    expect(merges(w.remoteDir, "story/issue-1")).toBe(1);
    expect(w.forge.forSubject("issue-1-s1")!.state).toBe("merged");
  });

  test("a local commit on the parent's branch that is not an unpushed slice merge still fails the door", () => {
    const { s1 } = children({ s1: { "a.txt": "a\n" } });
    const wt = w.ctx.paths.worktree("issue-1");
    writeFileSync(join(wt, "stray.txt"), "x\n");
    git(["add", "-A"], { cwd: wt });
    git(["commit", "-q", "-m", "stray"], { cwd: wt });
    const [, fin] = crossDoor(s1!, landReq("issue-1-s1"));
    expect(fin.data.ok).toBe(false);
    expect(fin.data.result).toMatchObject({ error: "story/issue-1 has local commits the remote lacks" });
  });

  test("a child made by makeChild lands into its parent's branch too", () => {
    // the parent's branch must be on the remote: the split door makes it, here a plain push does
    git(["branch", "story/issue-1", "main"], { cwd: w.repo });
    w.remote.push("story/issue-1");
    makeChild(w, row("s9"));
    const s9 = makeChildCommit("s9");
    const [, fin] = crossDoor(s9, landReq("issue-1-s9"));
    expect(fin.data.ok).toBe(true);
    expect(merges(w.remoteDir, "story/issue-1")).toBe(1);
  });
});
