/**
 * Fan-out experiment, scenario group "failure" (fanout-goals §4, §5): escalation, re-plan, abandon and done judged
 * on the goal's own evidence, end to end through the CLI only, over real git (a bare remote, real journals, the
 * scripted harness). Each test is one scenario, named by its id.
 *
 * - failure-replan-through-spec-approved: a rejected slice escalation makes the epic's writer re-plan; the owner
 *   sees the new table at spec-approved before any replacement child exists (§5, scenario `replace`).
 * - failure-replan-stuck-abandon-epic: the writer can't re-plan, the owner rejects, the epic ends abandoned and the
 *   child-of end rule closes the open slice (§5, scenario `abandon`).
 * - failure-split-door-retry: a failed split escalates once; approving the escalation retries the door (§4.2).
 * - failure-done-on-own-evidence: a slice's own merge, and a story's merge with a base move in the same tick, close
 *   the subject on the done goal's own evidence (§4.1).
 */
import { afterEach, expect, test } from "bun:test";
import { chmodSync, existsSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ScriptStep } from "../../src/adapters/harness-scripted.ts";
import type { Entry } from "../../src/schema/index.ts";
import { homePaths } from "../../src/util/fs.ts";
import { git } from "../../src/util/git.ts";
import { CliWorld } from "../helpers/cli-world.ts";

let worlds: CliWorld[] = [];
afterEach(() => {
  for (const w of worlds) w.cleanup();
  worlds = [];
});

const world = (o: ConstructorParameters<typeof CliWorld>[0]): CliWorld => {
  const w = new CliWorld(o);
  worlds.push(w);
  return w;
};

interface Row {
  id: string;
  title: string;
  depends_on: string[];
  replaces?: string;
}
const row = (id: string, depends_on: string[] = [], replaces?: string): Row => ({ id, title: `Add ${id}`, depends_on, ...(replaces ? { replaces } : {}) });

const writerScript = (rows: Row[], spec = "# Files\n\nIn slices.\n"): ScriptStep[] => [
  { write: { path: "spec.md", content: spec } },
  { write: { path: "slices.json", content: `${JSON.stringify({ slices: rows }, null, 2)}\n` } },
  { cli: ["end", "ok"] },
];

const build = (file: string): ScriptStep[] => [
  { write: { path: file, content: `${file}\n` } },
  { commit: `add ${file}` },
  { cli: ["check", "tests"] },
  { cli: ["end", "ok"] },
];

const stuck = (note: string): ScriptStep[] => [{ cli: ["end", "stuck", "--note", note] }];

const EPIC_ISSUE = { 1: { title: "Files", labels: ["flaiwheel", "epic"], assignee: "you", body: "Add files in slices." } };

/** A driver that keeps every tick's output, so a failing expectation can print the whole run. */
class Driver {
  readonly ticks: string[][] = [];
  constructor(readonly w: CliWorld) {}

  tick(): string[] {
    const out = this.w.tick();
    this.ticks.push(out);
    return out;
  }

  /** Tick until a tick prints `nothing to do` (at most `max` ticks); returns the last tick's output. */
  untilQuiet(max = 20): string[] {
    for (let i = 0; i < max; i++) {
      const out = this.tick();
      if (out.join("\n") === "nothing to do") return out;
    }
    throw new Error(`not quiet after ${max} ticks:\n${this.dump()}`);
  }

  /** Tick until some line matches `re` (at most `max` ticks). */
  until(re: RegExp, max = 20): string[] {
    for (let i = 0; i < max; i++) {
      const out = this.tick();
      if (out.some((l) => re.test(l))) return out;
    }
    throw new Error(`no line ${re} after ${max} ticks:\n${this.dump()}`);
  }

  dump(): string {
    return this.ticks.map((t, i) => `--- tick ${i + 1}\n${t.join("\n")}`).join("\n");
  }
}

const remoteDir = (w: CliWorld) => join(w.root, "remote.git");
const remoteMerges = (w: CliWorld, ref: string) => Number(git(["rev-list", "--merges", "--count", ref], { cwd: remoteDir(w) }));
const journalIds = (w: CliWorld) =>
  readdirSync(homePaths(w.home).journalsDir)
    .filter((f) => f.endsWith(".jsonl"))
    .map((f) => f.slice(0, -".jsonl".length))
    .sort();
const closedOf = (w: CliWorld, subject: string) => w.entries(subject).findLast((e) => e.kind === "subject.closed");
const ofKind = <K extends Entry["kind"]>(entries: Entry[], kind: K) => entries.filter((e): e is Extract<Entry, { kind: K }> => e.kind === kind);

test("failure-replan-through-spec-approved", () => {
  const w = world({
    issues: EPIC_ISSUE,
    files: { "ok.txt": "ok\n" },
    agents: {
      "writer/slice@issue-1": [
        writerScript([row("s1"), row("s2", ["s1"]), row("s3", ["s2"])]),
        // the re-plan: sealed slices stay as they are, s2b stands for the abandoned s2
        writerScript([row("s1"), row("s2", ["s1"]), row("s3", ["s2"]), row("s2b", ["s1"], "s2")], "# Files\n\nIn slices; s2 again as s2b.\n"),
      ],
      "builder@issue-1-s1": [build("a.txt")],
      "builder@issue-1-s2": [stuck("cannot build b")],
      "builder@issue-1-s2b": [build("b.txt")],
      "builder@issue-1-s3": [build("c.txt")],
      judge: [[{ cli: ["end", "ok"] }]],
    },
  });
  const d = new Driver(w);
  try {
    d.tick();
    const firstWait = ofKind(w.entries(), "waiting").find((e) => e.data.goal === "spec-approved");
    const h1 = firstWait?.data.versions.spec;
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
    w.ok(["approve", "issue-1", "spec-approved"]);
    d.until(/^issue-1-s2:\d+ runtime waiting escalation for owner/);
    d.untilQuiet();
    expect(closedOf(w, "issue-1-s1")?.data).toEqual({ reason: "landed" });
    w.ok(["reject", "issue-1-s2", "escalation", "--note", "drop s2"]);
    d.untilQuiet();

    // the re-plan waits for the owner at spec-approved, with the new text hash
    const md = w.waitingMd();
    const m = /^- issue-1 spec-approved · spec ([0-9a-f]{64})/m.exec(md);
    expect(m, md).not.toBeNull();
    const h2 = m![1]!;
    expect(h2).not.toBe(h1);
    // no replacement child exists before the owner approves
    expect(journalIds(w)).toEqual(["issue-1", "issue-1-s1", "issue-1-s2", "issue-1-s3"]);
    expect(closedOf(w, "issue-1-s2")?.data).toEqual({ reason: "abandoned" });

    w.ok(["approve", "issue-1", "spec-approved"]);
    d.until(/^issue-1:\d+ runtime waiting ready-approved for owner/, 25);
    // an approve goal's evidence is its `decided` entry (SPEC §6): two approvals, one per text hash
    const approvedSpec = ofKind(w.entries(), "decided").filter((e) => e.data.goal === "spec-approved" && e.data.verdict === "approve");
    expect(approvedSpec).toHaveLength(2);
    expect(approvedSpec.map((e) => e.data.versions.spec)).toEqual([h1, h2]);
    const splits = ofKind(w.entries(), "door.finished").filter((e) => e.data.door === "split");
    expect(splits.map((e) => [e.data.key, e.data.ok])).toEqual([
      ["issue-1/split/1", true],
      ["issue-1/split/2", true],
    ]);
    expect((splits[1]!.data.result as { made: string[] }).made).toEqual(["s2b"]);
    expect(closedOf(w, "issue-1-s2b")?.data).toEqual({ reason: "landed" });
    expect(closedOf(w, "issue-1-s3")?.data).toEqual({ reason: "landed" });

    // the epic then merges
    w.ok(["approve", "issue-1", "ready-approved"]);
    d.tick();
    const pr = w.forge().forSubject("issue-1");
    expect(pr?.base).toBe("main");
    w.ok(["world", "merge", String(pr!.number)]);
    d.untilQuiet();
    expect(closedOf(w, "issue-1")?.data).toEqual({ reason: "merged" });
    const story = git(["ls-tree", "--name-only", "refs/heads/story/issue-1"], { cwd: remoteDir(w) }).split("\n");
    expect(story).toEqual(expect.arrayContaining(["a.txt", "b.txt", "c.txt"]));
  } catch (err) {
    console.log(d.dump());
    throw err;
  }
}, 600_000);

test("failure-replan-stuck-abandon-epic", () => {
  const w = world({
    issues: EPIC_ISSUE,
    files: { "ok.txt": "ok\n" },
    agents: {
      "writer/slice@issue-1": [writerScript([row("s1"), row("s2"), row("s3", ["s1", "s2"])]), stuck("needs a new design")],
      "builder@issue-1-s1": [stuck("cannot build a")],
      "builder@issue-1-s2": [build("b.txt")],
      "builder@issue-1-s3": [build("c.txt")],
      judge: [[{ cli: ["end", "ok"] }]],
    },
  });
  const d = new Driver(w);
  try {
    d.tick();
    w.ok(["approve", "issue-1", "spec-approved"]);
    d.until(/^issue-1-s1:\d+ runtime waiting escalation for owner/);
    d.untilQuiet();
    expect(closedOf(w, "issue-1-s2")?.data).toEqual({ reason: "landed" });
    w.ok(["reject", "issue-1-s1", "escalation", "--note", "drop s1"]);
    d.until(/^issue-1:\d+ runtime waiting escalation for owner/);
    w.ok(["reject", "issue-1", "escalation", "--note", "stop the epic"]);
    const last = d.untilQuiet();
    expect(last).toEqual(["nothing to do"]);

    expect(closedOf(w, "issue-1")?.data).toEqual({ reason: "abandoned" });
    expect(closedOf(w, "issue-1-s1")?.data).toEqual({ reason: "abandoned" });
    // s2 landed before the end and stays landed: one merge on the remote's story/issue-1
    expect(closedOf(w, "issue-1-s2")?.data).toEqual({ reason: "landed" });
    expect(remoteMerges(w, "refs/heads/story/issue-1")).toBe(1);
    // s3 closed by the child-of end rule, with a note naming its parent
    const s3 = closedOf(w, "issue-1-s3");
    expect(s3?.data).toEqual({ reason: "abandoned" });
    expect(s3?.author).toBe("runtime");
    expect(s3?.note).toMatch(/issue-1\b/);
    expect(w.forge().list().filter((p) => p.base === "main")).toEqual([]);
  } catch (err) {
    console.log(d.dump());
    throw err;
  }
}, 600_000);

test("failure-split-door-retry", () => {
  const w = world({
    issues: EPIC_ISSUE,
    files: { "ok.txt": "ok\n" },
    agents: {
      "writer/slice@issue-1": [writerScript([row("s1"), row("s2", ["s1"])])],
      "builder@issue-1-s1": [build("a.txt")],
      "builder@issue-1-s2": [build("b.txt")],
      judge: [[{ cli: ["end", "ok"] }]],
    },
  });
  const flag = join(w.root, "block-story");
  writeFileSync(flag, "");
  const hook = join(remoteDir(w), "hooks", "pre-receive");
  writeFileSync(
    hook,
    `#!/bin/sh\nwhile read old new ref; do\n  if [ "$ref" = refs/heads/story/issue-1 ] && [ -e ${JSON.stringify(flag)} ]; then\n    echo "story/issue-1 is blocked" >&2\n    exit 1\n  fi\ndone\nexit 0\n`,
  );
  chmodSync(hook, 0o755);
  const d = new Driver(w);
  try {
    d.tick();
    w.ok(["approve", "issue-1", "spec-approved"]);
    d.tick();

    let entries = w.entries();
    const failed = ofKind(entries, "door.finished").find((e) => e.data.door === "split");
    expect(failed?.data.ok).toBe(false);
    expect(failed?.data.key).toBe("issue-1/split/1");
    expect(JSON.stringify(failed?.data.result)).toMatch(/push|pre-receive|blocked|rejected/);
    const esc = ofKind(entries, "escalated");
    expect(esc).toHaveLength(1);
    expect(esc[0]!.data.reason).toMatch(/^split failed/);
    expect(esc[0]!.seq).toBeGreaterThan(failed!.seq);
    expect(existsSync(homePaths(w.home).journal("issue-1-s1"))).toBe(false);
    expect(existsSync(homePaths(w.home).journal("issue-1-s2"))).toBe(false);

    rmSync(flag);
    w.ok(["approve", "issue-1", "escalation"]);
    const afterApproval = d.tick();
    entries = w.entries();
    const requested = ofKind(entries, "door.requested").filter((e) => e.data.door === "split");
    expect(requested.map((e) => e.data.key)).toEqual(["issue-1/split/1", "issue-1/split/2"]);
    const finished = ofKind(entries, "door.finished").filter((e) => e.data.door === "split");
    expect(finished.map((e) => [e.data.key, e.data.ok])).toEqual([
      ["issue-1/split/1", false],
      ["issue-1/split/2", true],
    ]);
    expect((finished[1]!.data.result as { made: string[] }).made).toEqual(["s1", "s2"]);
    expect(ofKind(entries, "escalated")).toHaveLength(1);
    expect(afterApproval.some((l) => /^issue-1-s1:\d+ runtime subject\.started slice /.test(l))).toBe(true);
    expect(afterApproval.some((l) => /^issue-1-s1:\d+ runtime run\.started /.test(l))).toBe(false);

    // the children work from the following tick
    const next = d.tick();
    expect(next.some((l) => /^issue-1-s1:\d+ runtime run\.started issue-1-s1-r1 builder /.test(l))).toBe(true);
    expect(ofKind(w.entries(), "escalated")).toHaveLength(1);
  } catch (err) {
    console.log(d.dump());
    throw err;
  }
}, 600_000);

test("failure-done-on-own-evidence", () => {
  // Part A: an epic with a single slice; s1's own merge moves its base, and it still closes landed, once
  const a = world({
    issues: EPIC_ISSUE,
    files: { "ok.txt": "ok\n" },
    agents: {
      "writer/slice@issue-1": [writerScript([row("s1")])],
      "builder@issue-1-s1": [build("a.txt")],
      judge: [[{ cli: ["end", "ok"] }]],
    },
  });
  const da = new Driver(a);
  try {
    da.tick();
    a.ok(["approve", "issue-1", "spec-approved"]);
    da.until(/^issue-1-s1:\d+ runtime subject\.closed landed$/);
    da.untilQuiet();

    const s1 = a.entries("issue-1-s1");
    const lands = s1.filter((e) => e.kind === "door.finished" && e.data.door === "merge-into-parent");
    expect(lands).toHaveLength(1);
    expect(lands[0]!.kind === "door.finished" && lands[0]!.data.ok).toBe(true);
    // right after the door the subject closes: only the world's readings of what the merge moved (the base
    // story/issue-1 re-read mid-tick, the slice's branch) may sit between, no runtime or agent entry
    const i = s1.indexOf(lands[0]!);
    const c = s1.findIndex((e) => e.kind === "subject.closed");
    expect(c).toBeGreaterThan(i);
    expect(s1[c]!.data).toEqual({ reason: "landed" });
    expect(s1.slice(i + 1, c).map((e) => `${e.author} ${e.kind}`)).toEqual(s1.slice(i + 1, c).map(() => "world observed"));
    expect(s1.slice(i + 1).filter((e) => e.kind === "door.requested")).toEqual([]);
    expect(remoteMerges(a, "refs/heads/story/issue-1")).toBe(1);
    const merges = git(["log", "--merges", "--format=%s", "refs/heads/story/issue-1"], { cwd: remoteDir(a) }).split("\n");
    expect(merges).toHaveLength(1);
    expect(merges[0]).toMatch(/\bslice s1\b/);
    // the merge's second parent is the slice's branch head, holding its file
    expect(git(["ls-tree", "--name-only", "refs/heads/story/issue-1^2"], { cwd: remoteDir(a) }).split("\n")).toContain("a.txt");
  } catch (err) {
    console.log(da.dump());
    throw err;
  }

  // Part B: a separate story issue #2 runs to ready; the forge merges it and main moves in the same tick
  const b = world({
    issues: { 2: { title: "Add ok file", labels: ["flaiwheel"], assignee: "you", body: "Please add ok.txt." } },
    agents: {
      "writer@issue-2": [[{ write: { path: "spec.md", content: "# Add ok file\n\nWrite ok.txt containing ok.\n" } }, { cli: ["end", "ok"] }]],
      "builder@issue-2": [build("ok.txt").map((s) => ("write" in s ? { write: { path: "ok.txt", content: "ok\n" } } : s))],
      judge: [[{ cli: ["end", "ok"] }]],
    },
  });
  const db = new Driver(b);
  try {
    db.tick();
    b.ok(["approve", "issue-2", "spec-approved"]);
    db.until(/^issue-2:\d+ runtime waiting ready-approved for owner/);
    b.ok(["approve", "issue-2", "ready-approved"]);
    db.until(/^issue-2:\d+ runtime waiting merged for world/);
    const pr = b.forge().forSubject("issue-2");
    expect(pr).toBeDefined();
    const before = b.entries("issue-2").length;
    b.ok(["world", "merge", String(pr!.number)]);
    b.ok(["world", "push-base", "x.txt", "y"]);
    const first = db.tick();
    const second = db.tick();

    const after = b.entries("issue-2").slice(before);
    const prMerged = after.findIndex((e) => e.kind === "observed" && e.data.sensor === "pr-merged" && JSON.stringify(e.data.value).includes("merged"));
    const closed = after.findIndex((e) => e.kind === "subject.closed");
    expect(prMerged, first.join("\n")).toBeGreaterThanOrEqual(0);
    expect(closed, first.join("\n")).toBeGreaterThan(prMerged);
    expect(after[closed]!.data).toEqual({ reason: "merged" });
    // the same tick saw main move
    expect(after.some((e) => e.kind === "observed" && e.data.sensor === "base")).toBe(true);
    expect(after.filter((e) => e.kind === "door.requested" && e.data.door === "update-branch")).toEqual([]);
    expect(second).toEqual(["nothing to do"]);
  } catch (err) {
    console.log(db.dump());
    throw err;
  }
}, 600_000);
