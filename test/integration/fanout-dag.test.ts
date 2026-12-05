/**
 * Fan-out experiment, group "dag" (fanout-goals §1-§4): dependency shapes end to end, through the CLI only, over
 * real git. Chain, diamond, same-tick independents, a re-plan through `replaces`, and waits on subjects that don't
 * count against `limits.wait`. Each test drives ticks, owner commands and the scripted harness as
 * `fanout-chain.test.ts` does, and asserts on journals, the local remote's branches and trees, and the forge's PRs.
 * Set FANOUT_DAG_DUMP=<dir> to write each scenario's tick output there.
 */
import { afterEach, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ScriptStep } from "../../src/adapters/harness-scripted.ts";
import type { Entry } from "../../src/schema/index.ts";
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
  replaces?: string;
}

const table = (rows: Row[]): string => `${JSON.stringify({ slices: rows }, null, 2)}\n`;

const writeTable = (rows: Row[], spec = "# Slices\n\nThe work, sliced.\n"): ScriptStep[] => [
  { write: { path: "spec.md", content: spec } },
  { write: { path: "slices.json", content: table(rows) } },
];

/** A builder that writes one file, commits, checks and ends ok. */
const build = (file: string): ScriptStep[] => [
  { write: { path: file, content: `${file}\n` } },
  { commit: `add ${file}` },
  { cli: ["check", "tests"] },
  { cli: ["end", "ok"] },
];

/** A builder that appends a line to chain.txt (on top of whatever its base already holds). */
const append = (line: string): ScriptStep[] => [
  { sh: `echo ${line} >> chain.txt` },
  { commit: `chain ${line}` },
  { cli: ["check", "tests"] },
  { cli: ["end", "ok"] },
];

const stuck = (note: string): ScriptStep[] => [{ cli: ["end", "stuck", "--note", note] }];

function epicWorld(agents: Record<string, ScriptStep[][]>): CliWorld {
  return new CliWorld({
    agents: { judge: [[{ cli: ["end", "ok"] }]], ...agents },
    files: { "ok.txt": "ok\n" }, // test.sh greps ok.txt: every `check tests` passes
    issues: { 1: { title: "Epic", labels: ["flaiwheel", "epic"], assignee: "you", body: "Slice it." } },
  });
}

/** Ticks with their output kept, and lookups over it. */
class Drive {
  readonly ticks: string[][] = [];
  constructor(
    readonly cw: CliWorld,
    readonly name: string,
  ) {}

  tick(): string[] {
    const out = this.cw.tick();
    this.ticks.push(out);
    this.dump();
    return out;
  }

  owner(args: string[]): string[] {
    const out = this.cw.ok(args);
    this.ticks.push([`$ flaiwheel ${args.join(" ")}`, ...out]);
    this.dump();
    return out;
  }

  /** Tick until a tick prints a line matching `re` (or `max` ticks); true when it did. */
  until(re: RegExp, max = 20): boolean {
    for (let i = 0; i < max; i++) if (this.tick().some((l) => re.test(l))) return true;
    return false;
  }

  /** Tick until a tick prints only `nothing to do`. */
  quiet(max = 20): boolean {
    for (let i = 0; i < max; i++) if (this.tick().join("\n") === "nothing to do") return true;
    return false;
  }

  text(): string {
    return this.ticks.map((t) => t.join("\n")).join("\n---\n");
  }

  lines(): string[] {
    return this.ticks.flat();
  }

  /** The first line matching `re`: its tick index and its position over all output. */
  where(re: RegExp): { tick: number; at: number; line: string } {
    let at = 0;
    for (let i = 0; i < this.ticks.length; i++) {
      for (const l of this.ticks[i]!) {
        if (re.test(l)) return { tick: i, at, line: l };
        at++;
      }
    }
    throw new Error(`no line ${re} in:\n${this.text()}`);
  }

  has(re: RegExp): boolean {
    return this.lines().some((l) => re.test(l));
  }

  private dump(): void {
    const dir = process.env.FANOUT_DAG_DUMP;
    if (!dir) return;
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${this.name}.txt`), `${this.text()}\n`);
  }
}

/** The epic's whole road: spec, approve, slices land, ready-approved, the epic's PR merged by the world. */
function runToEnd(d: Drive): void {
  const tick0 = d.tick();
  expect(tick0.some((l) => /^issue-1:\d+ runtime waiting spec-approved for owner/.test(l))).toBe(true);
  d.owner(["approve", "issue-1", "spec-approved"]);
  finish(d);
}

/** From an approved spec: tick to ready-approved, approve, open the epic's PR, merge it, tick until quiet. */
function finish(d: Drive): void {
  const ready = d.until(/^issue-1:\d+ runtime waiting ready-approved for owner/, 30);
  if (!ready) throw new Error(`the epic never waited at ready-approved:\n${d.text()}`);
  d.owner(["approve", "issue-1", "ready-approved"]);
  d.tick();
  const pr = d.cw.forge().forSubject("issue-1");
  if (!pr) throw new Error(`no epic PR:\n${d.text()}`);
  expect(pr.base).toBe("main");
  d.cw.ok(["world", "merge", String(pr.number)]);
  if (!d.quiet()) throw new Error(`never quiet:\n${d.text()}`);
}

const remoteDir = (cw: CliWorld) => join(cw.root, "remote.git");
const remoteRef = (cw: CliWorld, ref: string) => git(["rev-parse", ref], { cwd: remoteDir(cw) });

/** The merge commit on the remote's story/issue-1 that landed slice `id`. */
function mergeOf(cw: CliWorld, id: string): string {
  const log = git(["log", "--merges", "--first-parent", "--format=%H %s", "refs/heads/story/issue-1"], { cwd: remoteDir(cw) });
  const line = log.split("\n").find((l) => l.includes(`Merge slice ${id} (`));
  if (!line) throw new Error(`no merge of slice ${id} on story/issue-1:\n${log}`);
  return line.split(" ")[0]!;
}

const isAncestor = (cw: CliWorld, a: string, b: string): boolean =>
  gitRaw(["merge-base", "--is-ancestor", a, b], { cwd: remoteDir(cw) }).code === 0;

/** The first commit a slice's builder made: the oldest non-merge on story/<child>'s first-parent line that story/issue-1 lacked just before the slice merged. */
function firstBuilderCommit(cw: CliWorld, child: string): string {
  const head = remoteRef(cw, `refs/heads/story/${child}`);
  const own = git(["rev-list", "--reverse", "--first-parent", "--no-merges", head, "--not", mergeOfChildFirstParent(cw, child)], {
    cwd: remoteDir(cw),
  });
  const first = own.split("\n").filter(Boolean)[0];
  if (!first) throw new Error(`no builder commit on story/${child}`);
  return first;
}

/** story/issue-1 just before slice `child` merged into it (the merge's first parent). */
function mergeOfChildFirstParent(cw: CliWorld, child: string): string {
  const id = child.slice("issue-1-".length);
  return git(["rev-parse", `${mergeOf(cw, id)}^1`], { cwd: remoteDir(cw) });
}

const closedReason = (cw: CliWorld, subject: string): string | undefined => {
  const e = cw.entries(subject).findLast((x) => x.kind === "subject.closed");
  return e?.kind === "subject.closed" ? (e.data as { reason: string }).reason : undefined;
};

const observedValues = (cw: CliWorld, subject: string, sensor: string): unknown[] =>
  cw
    .entries(subject)
    .filter((e): e is Extract<Entry, { kind: "observed" }> => e.kind === "observed" && e.data.sensor === sensor)
    .map((e) => e.data.value);

const prSummary = (cw: CliWorld) => cw.forge().list().map((p) => ({ number: p.number, base: p.base, state: p.state, branch: p.branch }));

// ---------------------------------------------------------------- dag-chain

test("dag-chain", () => {
  const rows: Row[] = [
    { id: "s1", title: "One", depends_on: [] },
    { id: "s2", title: "Two", depends_on: ["s1"] },
    { id: "s3", title: "Three", depends_on: ["s2"] },
  ];
  const cw = (w = epicWorld({
    "writer/slice@issue-1": [[...writeTable(rows), { cli: ["end", "ok"] }]],
    "builder@issue-1-s1": [append("s1")],
    "builder@issue-1-s2": [append("s2")],
    "builder@issue-1-s3": [append("s3")],
  }));
  const d = new Drive(cw, "dag-chain");
  runToEnd(d);

  // 4 PRs: three slices into story/issue-1 and merged, the epic's into main
  const prs = prSummary(cw);
  expect(prs.map(({ number, base, state }) => ({ number, base, state }))).toEqual([
    { number: 1, base: "story/issue-1", state: "merged" },
    { number: 2, base: "story/issue-1", state: "merged" },
    { number: 3, base: "story/issue-1", state: "merged" },
    { number: 4, base: "main", state: "merged" },
  ]);

  // s2's deps are pending until s1 closes landed, then hold
  const s2Deps = observedValues(cw, "issue-1-s2", "deps-merged") as { needs: string[]; covered: string[] }[];
  expect(s2Deps[0]).toEqual({ needs: ["s1"], covered: [] });
  expect(s2Deps.at(-1)).toEqual({ needs: ["s1"], covered: ["s1"] });
  const s1Landed = d.where(/^issue-1-s1:\d+ runtime subject\.closed landed$/);
  const s2Holds = d.where(/^issue-1-s2:\d+ world observed deps-merged .*"covered":\["s1"\]/);
  expect(s2Holds.at).toBeGreaterThan(s1Landed.at);
  const s3Holds = d.where(/^issue-1-s3:\d+ world observed deps-merged .*"covered":\["s2"\]/);
  expect(s3Holds.at).toBeGreaterThan(d.where(/^issue-1-s2:\d+ runtime subject\.closed landed$/).at);

  // each builder's first commit sits on a story/issue-1 that already holds its dependency's merge
  expect(isAncestor(cw, mergeOf(cw, "s1"), remoteRef(cw, "refs/heads/story/issue-1-s2"))).toBe(true);
  expect(isAncestor(cw, mergeOf(cw, "s2"), remoteRef(cw, "refs/heads/story/issue-1-s3"))).toBe(true);
  expect(isAncestor(cw, mergeOf(cw, "s1"), firstBuilderCommit(cw, "issue-1-s2"))).toBe(true);
  expect(isAncestor(cw, mergeOf(cw, "s2"), firstBuilderCommit(cw, "issue-1-s3"))).toBe(true);

  // no update-branch failure or rework anywhere
  expect(d.lines().filter((l) => /door\.finished update-branch .*(failed|conflict)/.test(l))).toEqual([]);
  const planned = ["issue-1", "issue-1-s1", "issue-1-s2", "issue-1-s3"].flatMap((s) =>
    cw.entries(s).filter((e) => e.kind === "run.planned"),
  );
  expect(planned.filter((e) => e.kind === "run.planned" && e.data.rework).map((e) => `${e.subject} ${JSON.stringify(e.data)}`)).toEqual([]);

  // chain.txt on story/issue-1: three lines in order
  expect(git(["show", "refs/heads/story/issue-1:chain.txt"], { cwd: remoteDir(cw) })).toBe("s1\ns2\ns3");

  expect(closedReason(cw, "issue-1-s1")).toBe("landed");
  expect(closedReason(cw, "issue-1-s2")).toBe("landed");
  expect(closedReason(cw, "issue-1-s3")).toBe("landed");
  expect(closedReason(cw, "issue-1")).toBe("merged");
}, 600_000);

// ---------------------------------------------------------------- dag-diamond

test("dag-diamond", () => {
  const rows: Row[] = [
    { id: "s1", title: "Base", depends_on: [] },
    { id: "s2", title: "Left", depends_on: ["s1"] },
    { id: "s3", title: "Right", depends_on: ["s1"] },
    { id: "s4", title: "Join", depends_on: ["s2", "s3"] },
  ];
  const cw = (w = epicWorld({
    "writer/slice@issue-1": [[...writeTable(rows), { cli: ["end", "ok"] }]],
    "builder@issue-1-s1": [build("a.txt")],
    "builder@issue-1-s2": [build("b.txt")],
    "builder@issue-1-s3": [build("c.txt")],
    "builder@issue-1-s4": [build("d.txt")],
  }));
  const d = new Drive(cw, "dag-diamond");
  runToEnd(d);

  const prs = prSummary(cw);
  expect(prs).toHaveLength(5);
  expect(prs.slice(0, 4).every((p) => p.base === "story/issue-1" && p.state === "merged")).toBe(true);
  expect(prs[4]).toMatchObject({ number: 5, base: "main", state: "merged" });

  // s2's and s3's builders start in the same tick
  const s2b = d.where(/^issue-1-s2:\d+ runtime run\.started issue-1-s2-r\d+ builder /);
  const s3b = d.where(/^issue-1-s3:\d+ runtime run\.started issue-1-s3-r\d+ builder /);
  expect(s3b.tick).toBe(s2b.tick);

  // s4's deps-merged: 1 of 2 covered, then 2 of 2 (holds). An observation is written only when its value changes
  // (SPEC §6) and settle takes subjects in order (SPEC §12), so when s2 and s3 land in one tick (identical scripts
  // started together) s4, settled after both, reads 2 of 2 at once: there is no 1-of-2 value to record (NOTES.md,
  // fan-out experiment heading). Either way s4 holds only once both have landed.
  const s4Deps = (observedValues(cw, "issue-1-s4", "deps-merged") as { needs: string[]; covered: string[] }[]).map((v) => v.covered.length);
  const s2Landed = d.where(/^issue-1-s2:\d+ runtime subject\.closed landed$/);
  const s3Landed = d.where(/^issue-1-s3:\d+ runtime subject\.closed landed$/);
  expect(s4Deps).toEqual(s2Landed.tick === s3Landed.tick ? [0, 2] : [0, 1, 2]);
  const s4Holds = d.where(/^issue-1-s4:\d+ world observed deps-merged .*"covered":\["s2","s3"\]/);
  expect(s4Holds.at).toBeGreaterThan(Math.max(s2Landed.at, s3Landed.at));

  // story/issue-1-s4 holds both s2's and s3's merges
  const s4Head = remoteRef(cw, "refs/heads/story/issue-1-s4");
  expect(isAncestor(cw, mergeOf(cw, "s2"), s4Head)).toBe(true);
  expect(isAncestor(cw, mergeOf(cw, "s3"), s4Head)).toBe(true);

  // no conflicts
  expect(d.lines().filter((l) => /conflict/i.test(l))).toEqual([]);
  expect(d.lines().filter((l) => /door\.finished .* failed/.test(l))).toEqual([]);

  const files = git(["ls-tree", "--name-only", "refs/heads/story/issue-1"], { cwd: remoteDir(cw) }).split("\n");
  for (const f of ["a.txt", "b.txt", "c.txt", "d.txt"]) expect(files).toContain(f);
  for (const s of ["s1", "s2", "s3", "s4"]) expect(closedReason(cw, `issue-1-${s}`)).toBe("landed");
  expect(closedReason(cw, "issue-1")).toBe("merged");
}, 600_000);

// ---------------------------------------------------------------- dag-independent-same-tick

test("dag-independent-same-tick", () => {
  const rows: Row[] = [
    { id: "s1", title: "A", depends_on: [] },
    { id: "s2", title: "B", depends_on: [] },
    { id: "s3", title: "C", depends_on: [] },
  ];
  const cw = (w = epicWorld({
    "writer/slice@issue-1": [[...writeTable(rows), { cli: ["end", "ok"] }]],
    "builder@issue-1-s1": [build("a.txt")],
    "builder@issue-1-s2": [build("b.txt")],
    "builder@issue-1-s3": [build("c.txt")],
  }));
  const d = new Drive(cw, "dag-independent-same-tick");
  d.tick();
  d.owner(["approve", "issue-1", "spec-approved"]);
  expect(d.until(/^issue-1:\d+ runtime waiting ready-approved for owner/, 30)).toBe(true);

  // the tick after the split starts one builder per child
  const split = d.where(/^issue-1:\d+ runtime door\.finished split issue-1\/split\/1 ok/);
  const next = d.ticks[split.tick + 1]!;
  for (const s of ["s1", "s2", "s3"]) {
    expect(next.filter((l) => new RegExp(`^issue-1-${s}:\\d+ runtime run\\.started issue-1-${s}-r\\d+ builder `).test(l))).toHaveLength(1);
  }
  expect(next.filter((l) => / runtime run\.started \S+ builder /.test(l))).toHaveLength(3);

  // merges serialised in subject order
  const landed = ["s1", "s2", "s3"].map((s) => d.where(new RegExp(`^issue-1-${s}:\\d+ runtime door\\.finished merge-into-parent \\S+ ok`)).at);
  expect(landed[0]!).toBeLessThan(landed[1]!);
  expect(landed[1]!).toBeLessThan(landed[2]!);
  const merges = git(["log", "--merges", "--first-parent", "--reverse", "--format=%s", "refs/heads/story/issue-1"], { cwd: remoteDir(cw) }).split("\n");
  expect(merges.map((m) => m.match(/^Merge slice (s\d)/)?.[1])).toEqual(["s1", "s2", "s3"]);

  // s2 and s3 cross a clean update-branch after the earlier merges; no door fails
  for (const [s, prev] of [
    ["s2", "s1"],
    ["s3", "s2"],
  ] as const) {
    const prevLanded = d.where(new RegExp(`^issue-1-${prev}:\\d+ runtime door\\.finished merge-into-parent \\S+ ok`)).at;
    const ub = d.lines().findIndex((l, i) => i > prevLanded && new RegExp(`^issue-1-${s}:\\d+ runtime door\\.finished update-branch \\S+ ok`).test(l));
    expect(ub).toBeGreaterThan(prevLanded);
    expect(ub).toBeLessThan(landed[s === "s2" ? 1 : 2]!);
  }
  expect(d.lines().filter((l) => /runtime door\.finished \S+ \S+ failed/.test(l) || /door\.finished .* not ok/.test(l))).toEqual([]);
  const doorFails = ["issue-1", "issue-1-s1", "issue-1-s2", "issue-1-s3"].flatMap((s) =>
    cw.entries(s).filter((e) => e.kind === "door.finished" && !e.data.ok),
  );
  expect(doorFails.map((e) => `${e.subject} ${JSON.stringify(e.data)}`)).toEqual([]);

  expect(git(["rev-list", "--merges", "--first-parent", "--count", "refs/heads/story/issue-1"], { cwd: remoteDir(cw) })).toBe("3");
}, 600_000);

// ---------------------------------------------------------------- dag-deps-via-replaces

test("dag-deps-via-replaces", () => {
  const rows: Row[] = [
    { id: "s1", title: "One", depends_on: [] },
    { id: "s2", title: "Two", depends_on: ["s1"] },
    { id: "s3", title: "Three", depends_on: ["s2"] },
  ];
  const dropped = rows.filter((r) => r.id !== "s2").map((r) => (r.id === "s3" ? { ...r, depends_on: ["s1"] } : r));
  const replanned: Row[] = [...rows, { id: "s2b", title: "Two again", depends_on: ["s1"], replaces: "s2" }];
  const cw = (w = epicWorld({
    "writer/slice@issue-1": [
      [...writeTable(rows), { cli: ["end", "ok"] }],
      [
        ...writeTable(dropped, "# Slices\n\nWithout s2.\n"),
        { cli: ["end", "ok"] },
        ...writeTable(replanned, "# Slices\n\ns2b replaces s2.\n"),
        { cli: ["end", "ok"] },
      ],
    ],
    "builder@issue-1-s1": [append("s1")],
    "builder@issue-1-s2": [stuck("cannot build two")],
    "builder@issue-1-s2b": [append("s2b")],
    "builder@issue-1-s3": [append("s3")],
  }));
  const d = new Drive(cw, "dag-deps-via-replaces");
  d.tick();
  d.owner(["approve", "issue-1", "spec-approved"]);
  if (!d.until(/^issue-1-s2:\d+ runtime waiting escalation for owner/, 30)) throw new Error(`issue-1-s2 never escalated:\n${d.text()}`);
  d.owner(["reject", "issue-1-s2", "escalation", "--note", "drop s2"]);
  if (!d.until(/^issue-1:\d+ runtime waiting spec-approved for owner/, 30)) throw new Error(`the re-plan never reached spec-approved:\n${d.text()}`);

  expect(closedReason(cw, "issue-1-s2")).toBe("abandoned");

  // children-merged failed on the abandoned s2; the re-plan is rework 1 of 2
  const children = observedValues(cw, "issue-1", "children-merged") as { merged: string[]; open: string[]; abandoned: string[] }[];
  expect(children.some((v) => v.abandoned.includes("s2"))).toBe(true);
  const replan = cw.entries("issue-1").filter((e) => e.kind === "run.planned" && e.data.capability === "writer/slice" && e.data.goal === "children");
  expect(replan).toHaveLength(1);
  expect(replan[0]!.kind === "run.planned" && replan[0]!.data.rework).toBe(true);
  expect(d.where(/^issue-1:\d+ runtime run\.planned \S+ writer\/slice for children: failed .*abandoned s2.*rework 1 of 2/).line).toBeDefined();

  // the run's transcript: end ok refused, naming the removed slice and the way out
  expect(d.has(/^ {2}\| .*refused/)).toBe(true);
  expect(d.has(/^ {2}\| .*slice s2 was removed.*add a new slice with replaces: s2/)).toBe(true);

  d.owner(["approve", "issue-1", "spec-approved"]);
  finish(d);

  // the second split made only s2b
  const splits = cw.entries("issue-1").filter((e) => e.kind === "door.finished" && e.data.door === "split" && e.data.ok);
  expect(splits).toHaveLength(2);
  const second = splits[1]!;
  expect(second.kind === "door.finished" && (second.data.result as { made: string[] }).made).toEqual(["s2b"]);

  // s3's deps hold after s2b lands while s2 never landed
  const s3Deps = observedValues(cw, "issue-1-s3", "deps-merged") as { needs: string[]; covered: string[] }[];
  expect(s3Deps.at(-1)).toEqual({ needs: ["s2"], covered: ["s2"] });
  const s2bLanded = d.where(/^issue-1-s2b:\d+ runtime subject\.closed landed$/);
  const s3Holds = d.where(/^issue-1-s3:\d+ world observed deps-merged .*"covered":\["s2"\]/);
  expect(s3Holds.at).toBeGreaterThan(s2bLanded.at);
  expect(closedReason(cw, "issue-1-s2")).toBe("abandoned");

  // 4 PRs, none for issue-1-s2
  const prs = cw.forge().list();
  expect(prs).toHaveLength(4);
  expect(prs.map((p) => p.branch)).not.toContain("story/issue-1-s2");
  expect(prs.at(-1)).toMatchObject({ base: "main", state: "merged" });
  for (const s of ["s1", "s2b", "s3"]) expect(closedReason(cw, `issue-1-${s}`)).toBe("landed");
  expect(closedReason(cw, "issue-1")).toBe("merged");
}, 600_000);

// ---------------------------------------------------------------- dag-subject-waits-ignore-wait-limit

test("dag-subject-waits-ignore-wait-limit", () => {
  const rows: Row[] = [
    { id: "s1", title: "One", depends_on: [] },
    { id: "s2", title: "Two", depends_on: ["s1"] },
  ];
  const cw = (w = epicWorld({
    "writer/slice@issue-1": [[...writeTable(rows), { cli: ["end", "ok"] }]],
    "builder@issue-1-s1": [stuck("blocked on something")],
    "builder@issue-1-s2": [build("b.txt")],
  }));
  const d = new Drive(cw, "dag-subject-waits-ignore-wait-limit");
  d.tick();
  d.owner(["approve", "issue-1", "spec-approved"]);
  if (!d.until(/^issue-1-s1:\d+ runtime waiting escalation for owner/, 20)) throw new Error(`issue-1-s1 never escalated:\n${d.text()}`);
  d.quiet(5);

  // four days on, over the 3d wait limit
  cw.now = new Date(Date.now() + 4 * 24 * 3600 * 1000).toISOString();
  d.tick();
  d.tick();

  const subjects = ["issue-1", "issue-1-s1", "issue-1-s2"];
  const escalated = subjects.flatMap((s) => cw.entries(s).filter((e) => e.kind === "escalated").map((e) => e.subject));
  expect(escalated).toEqual(["issue-1-s1"]);
  expect(cw.entries("issue-1-s2").some((e) => e.kind === "escalated")).toBe(false);
  expect(cw.entries("issue-1").some((e) => e.kind === "escalated")).toBe(false);
  expect(d.lines().filter((l) => /^issue-1(-s2)?:\d+ /.test(l) && /wait limit|waited|over 3d|limits\.wait/i.test(l))).toEqual([]);

  // s2 still pending on its deps, the epic on its children
  expect((observedValues(cw, "issue-1-s2", "deps-merged").at(-1) as { covered: string[] }).covered).toEqual([]);
  expect((observedValues(cw, "issue-1", "children-merged").at(-1) as { open: string[] }).open).toEqual(["s1", "s2"]);

  // waiting.md: the owner's part holds issue-1-s1's escalation only; and nothing else is listed (subject waits included)
  const md = cw.waitingMd();
  const ownerPart = md.split("# Waiting on the world")[0]!;
  expect(ownerPart.split("\n").filter((l) => l.startsWith("- "))).toEqual([
    expect.stringMatching(/^- issue-1-s1 escalation: run issue-1-s1-r1 stuck: blocked on something/),
  ]);
  expect(md.split("\n").filter((l) => l.startsWith("- "))).toHaveLength(1);
}, 600_000);
