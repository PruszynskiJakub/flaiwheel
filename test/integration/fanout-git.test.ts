/**
 * Fan-out experiment, group "git": real git under fan-out, driven through the CLI only (fanout-goals §2-§4).
 * Same-file conflicts between sibling slices, a base that moves under an epic, a stale slice updated cleanly, a
 * conflict resolution whose tree equals an earlier one (R1: open-pr's implied head), and crash replay of the split
 * and merge-into-parent doors with `FLAIWHEEL_FAULT=<door>.after_effect`.
 */
import { afterEach, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import type { ScriptStep } from "../../src/adapters/harness-scripted.ts";
import type { Entry, EntryOf } from "../../src/schema/index.ts";
import { homePaths } from "../../src/util/fs.ts";
import { git, gitRaw } from "../../src/util/git.ts";
import { CliWorld } from "../helpers/cli-world.ts";

let w: CliWorld | undefined;
afterEach(() => {
  w?.cleanup();
  w = undefined;
});

interface Row {
  id: string;
  title: string;
  depends_on: string[];
}

const writerScript = (slices: Row[]): ScriptStep[] => [
  { write: { path: "spec.md", content: `# Slices\n\n${slices.map((s) => `- ${s.id}: ${s.title}`).join("\n")}\n` } },
  { write: { path: "slices.json", content: `${JSON.stringify({ slices }, null, 2)}\n` } },
  { cli: ["end", "ok"] },
];

const build = (file: string, content: string): ScriptStep[] => [
  { write: { path: file, content: `${content}\n` } },
  { commit: `write ${file}` },
  { cli: ["check", "tests"] },
  { cli: ["end", "ok"] },
];

const TWO: Row[] = [
  { id: "s1", title: "First", depends_on: [] },
  { id: "s2", title: "Second", depends_on: [] },
];

function world(agents: Record<string, ScriptStep[][]>, files: Record<string, string> = {}): CliWorld {
  return (w = new CliWorld({
    agents: { judge: [[{ cli: ["end", "ok"] }]], ...agents },
    files: { "ok.txt": "ok\n", ...files }, // test.sh greps ok.txt: every `check tests` passes
    issues: { 1: { title: "Epic", labels: ["flaiwheel", "epic"], assignee: "you", body: "Split it." } },
  }));
}

const remoteDir = (cw: CliWorld) => join(cw.root, "remote.git");
const remoteGit = (cw: CliWorld, args: string[]) => git(args, { cwd: remoteDir(cw) });
const remoteHead = (cw: CliWorld, branch: string) => remoteGit(cw, ["rev-parse", `refs/heads/${branch}`]);
const remoteFile = (cw: CliWorld, branch: string, path: string) => remoteGit(cw, ["show", `refs/heads/${branch}:${path}`]);
const remoteFiles = (cw: CliWorld, branch: string) => remoteGit(cw, ["ls-tree", "--name-only", `refs/heads/${branch}`]).split("\n");
const remoteMerges = (cw: CliWorld, branch: string) => Number(remoteGit(cw, ["rev-list", "--merges", "--count", `refs/heads/${branch}`]));
const containsOnRemote = (cw: CliWorld, ref: string, sha: string) =>
  gitRaw(["merge-base", "--is-ancestor", sha, `refs/heads/${ref}`], { cwd: remoteDir(cw) }).code === 0;

const of = <K extends Entry["kind"]>(es: Entry[], kind: K): EntryOf<K>[] => es.filter((e) => e.kind === kind) as unknown as EntryOf<K>[];
const doorsFinished = (es: Entry[], door: string) => of(es, "door.finished").filter((e) => e.data.door === door);
const doorsRequested = (es: Entry[], door: string) => of(es, "door.requested").filter((e) => e.data.door === door);
const runsStarted = (es: Entry[], capability: string) => of(es, "run.started").filter((e) => e.data.capability === capability);
const evidenceOf = (es: Entry[], goal: string) => of(es, "evidence").filter((e) => e.data.goal === goal);
const closed = (es: Entry[]) => of(es, "subject.closed").map((e) => e.data.reason);

/** Tick until a tick prints only "nothing to do" or `stop` matches a line; returns every tick's output. */
function tickUntil(cw: CliWorld, ticks: string[][], stop?: RegExp, max = 20, extra: Record<string, string> = {}): string[] {
  let last: string[] = [];
  for (let i = 0; i < max; i++) {
    last = cw.tick(extra);
    ticks.push(last);
    if (last.join("\n") === "nothing to do") return last;
    if (stop && last.some((l) => stop.test(l))) return last;
  }
  return last;
}

const dump = (ticks: string[][]) => ticks.map((t, i) => `--- tick ${i}\n${t.join("\n")}`).join("\n");

/** Spec, approve, then tick until quiet. */
function runToQuiet(cw: CliWorld, ticks: string[][] = []): string[][] {
  ticks.push(cw.tick());
  cw.ok(["approve", "issue-1", "spec-approved"]);
  tickUntil(cw, ticks);
  return ticks;
}

/** The index of the first tick printing a line matching `re`. */
function tickOf(ticks: string[][], re: RegExp): number {
  const i = ticks.findIndex((t) => t.some((l) => re.test(l)));
  if (i < 0) throw new Error(`no line ${re} in:\n${dump(ticks)}`);
  return i;
}

const hasValue = (e: EntryOf<"observed">, sha: string) => JSON.stringify(e.data.value).includes(sha);
/** The tree a tests evidence ran at (tests are `on: code`, read as a tree). */
const testedTree = (e: EntryOf<"evidence">) => e.data.versions.code;

interface BranchSeen {
  seq: number;
  diff: string | null;
  tree: string;
  head: string;
}
const branchObservations = (es: Entry[], key: string): BranchSeen[] =>
  of(es, "observed")
    .filter((e) => e.data.sensor === "branch" && e.data.key === key)
    .map((e) => ({ seq: e.seq, ...(e.data.value as Omit<BranchSeen, "seq">) }));

/** An update-branch that merged: the branch as seen before and after it (the tree moved, the diff id did not). */
function expectCleanMerge(es: Entry[], branch: string, u: EntryOf<"door.finished">): void {
  const seen = branchObservations(es, branch);
  const before = seen.filter((b) => b.seq < u.seq).at(-1);
  const after = seen.find((b) => b.seq > u.seq);
  expect(before).toBeDefined();
  expect(after).toBeDefined();
  expect(u.data.ok).toBe(true);
  expect((u.data.result as { merged?: boolean }).merged).toBe(true);
  expect(after!.tree).toBe(u.data.versions.tree!);
  expect(after!.tree).not.toBe(before!.tree);
  expect(after!.diff).toBe(before!.diff);
}

const baseObservations = (es: Entry[], key: string) => of(es, "observed").filter((e) => e.data.sensor === "base" && e.data.key === key);

test("git-same-file-conflict", () => {
  const cw = world(
    {
      "writer/slice@issue-1": [writerScript(TWO)],
      "builder@issue-1-s1": [build("shared.txt", "s1")],
      "builder@issue-1-s2": [
        build("shared.txt", "s2"),
        [
          { sh: "git merge story/issue-1 || true" },
          { write: { path: "shared.txt", content: "s1+s2\n" } },
          { commit: "resolve shared.txt" },
          { cli: ["check", "tests"] },
          { cli: ["end", "ok"] },
        ],
      ],
    },
    { "shared.txt": "base\n" },
  );
  const ticks = runToQuiet(cw);
  const s1 = cw.entries("issue-1-s1");
  const s2 = cw.entries("issue-1-s2");

  // s1 closes landed first (subject order)
  const s1Closed = tickOf(ticks, /^issue-1-s1:\d+ runtime subject\.closed landed$/);
  const s2Closed = tickOf(ticks, /^issue-1-s2:\d+ runtime subject\.closed landed$/);
  expect(s1Closed).toBeLessThan(s2Closed);
  expect(closed(s1)).toEqual(["landed"]);
  expect(closed(s2)).toEqual(["landed"]);

  // s2 observes story/issue-1 at s1's merge in the same or the next tick
  const s1Merge = doorsFinished(s1, "merge-into-parent");
  expect(s1Merge).toHaveLength(1);
  const mergeSha = (s1Merge[0]!.data.result as { merge: string }).merge;
  const s1MergeTick = tickOf(ticks, /^issue-1-s1:\d+ runtime door\.finished merge-into-parent .* ok /);
  const seen = baseObservations(s2, "story/issue-1").find((e) => hasValue(e, mergeSha));
  expect(seen).toBeDefined();
  const seenTick = tickOf(ticks, new RegExp(`^issue-1-s2:${seen!.seq} `));
  expect(seenTick - s1MergeTick).toBeGreaterThanOrEqual(0);
  expect(seenTick - s1MergeTick).toBeLessThanOrEqual(1);

  // then update-branch fails naming shared.txt, and exactly one builder rework run for up-to-date
  const failedUpdate = doorsFinished(s2, "update-branch").filter((e) => !e.data.ok);
  expect(failedUpdate).toHaveLength(1);
  expect(JSON.stringify(failedUpdate[0]!.data.result)).toContain("shared.txt");
  expect(failedUpdate[0]!.seq).toBeGreaterThan(seen!.seq);
  const reworks = of(s2, "run.planned").filter((e) => e.data.rework);
  expect(reworks).toHaveLength(1);
  expect(reworks[0]!.data.capability).toBe("builder");
  expect(reworks[0]!.data.goal).toBe("up-to-date");
  expect(reworks[0]!.data.reason).toContain("rework 1 of 2");
  expect(reworks[0]!.seq).toBeGreaterThan(failedUpdate[0]!.seq);
  expect(runsStarted(s2, "builder")).toHaveLength(2);

  // tests run again on the resolution's tree; the judge re-reviews because the diff changed
  const tests = evidenceOf(s2, "tests");
  expect(tests).toHaveLength(2);
  const lastCode = evidenceOf(s2, "code").at(-1)!;
  expect(testedTree(tests[1]!)).toBe(lastCode.data.product.tree!);
  expect(testedTree(tests[1]!)).not.toBe(testedTree(tests[0]!));
  expect(runsStarted(s2, "judge")).toHaveLength(2);

  // merge-into-parent never fails, in any journal
  for (const s of ["issue-1", "issue-1-s1", "issue-1-s2"]) {
    expect(doorsFinished(cw.entries(s), "merge-into-parent").filter((e) => !e.data.ok)).toEqual([]);
  }

  // the remote: the resolution on story/issue-1, landed by two slice merges (its first-parent line)
  expect(remoteFile(cw, "story/issue-1", "shared.txt")).toBe("s1+s2");
  expect(Number(remoteGit(cw, ["rev-list", "--first-parent", "--merges", "--count", "refs/heads/story/issue-1"]))).toBe(2);
}, 300_000);

test("git-main-moves-during-epic", () => {
  const cw = world({
    "writer/slice@issue-1": [writerScript(TWO)],
    "builder@issue-1-s1": [build("a.txt", "a")],
    "builder@issue-1-s2": [build("b.txt", "b")],
  });
  const ticks: string[][] = [cw.tick()];
  cw.ok(["approve", "issue-1", "spec-approved"]);
  ticks.push(cw.tick());
  expect(ticks[1]!.some((l) => /door\.finished split .* ok/.test(l))).toBe(true);
  expect(ticks[1]!.some((l) => /merge-into-parent/.test(l))).toBe(false);
  cw.ok(["world", "push-base", "main.txt", "m"]);
  const mainHead = remoteHead(cw, "main");
  tickUntil(cw, ticks);
  const epicWaits = () => of(cw.entries("issue-1"), "waiting").filter((e) => e.data.goal === "ready-approved");
  expect(epicWaits().length).toBeGreaterThanOrEqual(1);
  cw.ok(["approve", "issue-1", "ready-approved"]);
  tickUntil(cw, ticks, undefined, 3);

  const epic = cw.entries("issue-1");
  // no slice reads main, and no slice update-branch merges main's head
  for (const s of ["issue-1-s1", "issue-1-s2"]) {
    const es = cw.entries(s);
    expect(baseObservations(es, "main")).toEqual([]);
    for (const f of doorsFinished(es, "update-branch")) expect(JSON.stringify(f.data.result)).not.toContain(mainHead);
    expect(closed(es)).toEqual(["landed"]);
  }

  // after both land: the epic's code (integrated-tree), then tests, review and pr
  const code = of(epic, "observed").filter((e) => e.data.sensor === "integrated-tree");
  expect(code.length).toBeGreaterThanOrEqual(1);
  const lastLanded = Math.max(...["issue-1-s1", "issue-1-s2"].map((s) => Date.parse(of(cw.entries(s), "subject.closed")[0]!.at)));
  expect(Date.parse(code[0]!.at)).toBeGreaterThanOrEqual(lastLanded);
  const seqOf = (goal: string) => evidenceOf(epic, goal)[0]?.seq ?? Infinity;
  const prSeq = doorsFinished(epic, "open-pr")[0]?.seq ?? Infinity;
  expect(code[0]!.seq).toBeLessThan(seqOf("tests"));
  expect(seqOf("tests")).toBeLessThan(seqOf("review"));
  expect(seqOf("review")).toBeLessThan(prSeq);

  // the epic's up-to-date merges main into story/issue-1 cleanly: the tree changes, the diff id does not
  const updates = doorsFinished(epic, "update-branch");
  const merging = updates.filter((u) => u.data.ok && (u.data.result as { merged?: boolean }).merged === true);
  expect(merging).toHaveLength(1);
  const u = merging[0]!;
  expect(u.data.result).toMatchObject({ base: mainHead });
  expectCleanMerge(epic, "story/issue-1", u);
  const ready = doorsFinished(epic, "mark-ready");
  expect(ready.length).toBeGreaterThanOrEqual(1);
  expect(u.seq).toBeLessThan(ready[0]!.seq);

  // PRs: slices into story/issue-1, the epic into main; the epic's branch holds main's head and every file
  const prs = cw.forge().list().map((p) => ({ number: p.number, base: p.base }));
  expect(prs).toEqual([
    { number: 1, base: "story/issue-1" },
    { number: 2, base: "story/issue-1" },
    { number: 3, base: "main" },
  ]);
  expect(containsOnRemote(cw, "story/issue-1", mainHead)).toBe(true);
  const files = remoteFiles(cw, "story/issue-1");
  for (const f of ["main.txt", "a.txt", "b.txt"]) expect(files).toContain(f);

  // ready-approved stays current: the owner is asked once
  expect(epicWaits()).toHaveLength(1);
  expect(of(epic, "decided").filter((d) => d.data.goal === "ready-approved")).toHaveLength(1);
}, 300_000);

test("git-stale-clean-update", () => {
  const cw = world({
    "writer/slice@issue-1": [writerScript(TWO)],
    "builder@issue-1-s1": [build("a.txt", "a")],
    "builder@issue-1-s2": [build("b.txt", "b")],
  });
  const ticks = runToQuiet(cw);
  // both build in the same tick
  expect(tickOf(ticks, /^issue-1-s1:\d+ runtime run\.started issue-1-s1-r1 builder /)).toBe(
    tickOf(ticks, /^issue-1-s2:\d+ runtime run\.started issue-1-s2-r1 builder /),
  );
  const s1 = cw.entries("issue-1-s1");
  const s2 = cw.entries("issue-1-s2");
  const mergeSha = (doorsFinished(s1, "merge-into-parent")[0]!.data.result as { merge: string }).merge;

  // s2 re-reads its base after s1 lands, and its up-to-date crosses again, merging cleanly
  const seen = baseObservations(s2, "story/issue-1").find((e) => hasValue(e, mergeSha));
  expect(seen).toBeDefined();
  const updates = doorsFinished(s2, "update-branch");
  expect(updates.every((x) => x.data.ok)).toBe(true);
  const merging = updates.filter((x) => (x.data.result as { merged?: boolean }).merged === true);
  expect(merging).toHaveLength(1);
  const u = merging[0]!;
  expect(u.seq).toBeGreaterThan(seen!.seq);
  expect(u.data.result).toMatchObject({ base: mergeSha });
  expectCleanMerge(s2, "story/issue-1-s2", u);

  // review stays current (one judge run); tests run again on the new tree; no builder rework
  expect(runsStarted(s2, "judge")).toHaveLength(1);
  const tests = evidenceOf(s2, "tests");
  expect(tests).toHaveLength(2);
  expect(testedTree(tests[1]!)).toBe(u.data.versions.tree!);
  expect(runsStarted(s2, "builder")).toHaveLength(1);
  expect(of(s2, "run.planned").filter((e) => e.data.rework)).toEqual([]);

  const land = doorsFinished(s2, "merge-into-parent");
  expect(land.map((x) => x.data.ok)).toEqual([true]);
  expect(closed(s2)).toEqual(["landed"]);
  const files = remoteFiles(cw, "story/issue-1");
  expect(files).toContain("a.txt");
  expect(files).toContain("b.txt");
}, 300_000);

test("git-resolution-tree-equals-earlier", () => {
  const cw = world(
    {
      "writer/slice@issue-1": [writerScript(TWO)],
      "builder@issue-1-s1": [build("shared.txt", "s1")],
      "builder@issue-1-s2": [
        build("shared.txt", "s2"),
        [
          { sh: "git merge story/issue-1 || true" },
          { write: { path: "shared.txt", content: "s2\n" } },
          { commit: "resolve shared.txt: keep s2" },
          { cli: ["end", "ok"] },
        ],
      ],
    },
    { "shared.txt": "base\n" },
  );
  runToQuiet(cw);
  const s2 = cw.entries("issue-1-s2");
  const codes = evidenceOf(s2, "code");
  expect(codes.length).toBeGreaterThanOrEqual(2);
  // the resolution's tree is s2's earlier tree, so tests do not run again
  expect(codes.at(-1)!.data.product.tree).toBe(codes[0]!.data.product.tree);
  expect(evidenceOf(s2, "tests")).toHaveLength(1);

  // open-pr's implied head moved (the merge commit): pr crosses again, its receipt names the pushed tree
  const prs = doorsFinished(s2, "open-pr").filter((e) => e.data.ok);
  expect(prs.length).toBeGreaterThanOrEqual(2);
  const lastPr = prs.at(-1)!;
  const pushedHead = lastPr.data.versions.head!;
  expect(pushedHead).not.toBe(prs[0]!.data.versions.head);
  expect((lastPr.data.result as { tree: string }).tree).toBe(remoteGit(cw, ["rev-parse", `${pushedHead}^{tree}`]));

  // the remote slice branch contains story/issue-1's head (as of s1's landing); up-to-date then holds
  const s1Merge = (doorsFinished(cw.entries("issue-1-s1"), "merge-into-parent")[0]!.data.result as { merge: string }).merge;
  expect(containsOnRemote(cw, "story/issue-1-s2", s1Merge)).toBe(true);
  const lastUpdate = doorsFinished(s2, "update-branch").at(-1)!;
  expect(lastUpdate.data.ok).toBe(true);
  expect(lastUpdate.seq).toBeGreaterThan(lastPr.seq);

  // merge-into-parent merges without conflict and never fails
  expect(doorsFinished(s2, "merge-into-parent").map((x) => x.data.ok)).toEqual([true]);
  expect(closed(s2)).toEqual(["landed"]);
  expect(remoteFile(cw, "story/issue-1", "shared.txt")).toBe("s2");
}, 300_000);

test("git-crash-replay-doors", () => {
  // Run A: split dies after its effect; the next tick replays it
  {
    const cw = world({ "writer/slice@issue-1": [writerScript(TWO)] });
    cw.tick();
    cw.ok(["approve", "issue-1", "spec-approved"]);
    const crashed = cw.run(["tick"], { FLAIWHEEL_FAULT: "split.after_effect" });
    expect(crashed.code).not.toBe(0);
    cw.tick();
    const journals = readdirSync(homePaths(cw.home).journalsDir)
      .filter((f) => f.endsWith(".jsonl"))
      .map((f) => f.slice(0, -".jsonl".length))
      .sort();
    expect(journals).toEqual(["issue-1", "issue-1-s1", "issue-1-s2"]);
    for (const s of ["issue-1-s1", "issue-1-s2"]) expect(of(cw.entries(s), "subject.started")).toHaveLength(1);
    const epic = cw.entries("issue-1");
    expect(doorsRequested(epic, "split").map((e) => e.data.key)).toEqual(["issue-1/split/1"]);
    const fin = doorsFinished(epic, "split");
    expect(fin).toHaveLength(1);
    expect(fin[0]!.data.ok).toBe(true);
    expect(fin[0]!.data.replayed).toBe(true);
    expect((fin[0]!.data.result as { made: string[] }).made).toEqual(["s1", "s2"]);
    cw.cleanup();
    w = undefined;
  }

  // Run B: merge-into-parent dies after its effect; the next tick replays it
  const cw = world({
    "writer/slice@issue-1": [writerScript([{ id: "s1", title: "Only", depends_on: [] }])],
    "builder@issue-1-s1": [build("a.txt", "a")],
  });
  cw.tick();
  cw.ok(["approve", "issue-1", "spec-approved"]);
  const requestedLand = () => doorsRequested(cw.entries("issue-1-s1"), "merge-into-parent").length > 0;
  let crashed = false;
  for (let i = 0; i < 10 && !crashed; i++) {
    const r = cw.run(["tick"], { FLAIWHEEL_FAULT: "merge-into-parent.after_effect" });
    if (r.code !== 0) {
      expect(requestedLand()).toBe(true);
      crashed = true;
    } else expect(requestedLand()).toBe(false);
  }
  expect(crashed).toBe(true);
  const ticks: string[][] = [];
  tickUntil(cw, ticks);
  const s1 = cw.entries("issue-1-s1");
  expect(doorsRequested(s1, "merge-into-parent")).toHaveLength(1);
  const fin = doorsFinished(s1, "merge-into-parent");
  expect(fin).toHaveLength(1);
  expect(fin[0]!.data.ok).toBe(true);
  expect(fin[0]!.data.replayed).toBe(true);
  expect(closed(s1)).toEqual(["landed"]);
  expect(remoteMerges(cw, "story/issue-1")).toBe(1);
  expect(cw.forge().forSubject("issue-1-s1")?.state).toBe("merged");
}, 300_000);
