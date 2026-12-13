/**
 * `flaiwheel end ok` (SPEC §10.1, §11): each delivered file the run's goal names is read from `$FLAIWHEEL_OUT` and
 * checked; any problem refuses the end (exit 3, one line per problem, nothing written) and the run goes on. A valid
 * `findings.json` becomes `finding.raised` / `finding.resolved` (author the run, at the run's diff), then
 * `run.ended` carries each delivered file's sha256. A file the goal doesn't name is ignored.
 */
import { afterEach, describe, expect, test, setDefaultTimeout } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { agentCommand } from "../../src/runtime/agent.ts";
import { IssueJournal } from "../../src/runtime/context.ts";
import { issueContext, openRuntime, type Runtime } from "../../src/runtime/repo.ts";
import { makeWorld, type World } from "../helpers/world.ts";
import { SPAWNING } from "../helpers/spawning.ts";

setDefaultTimeout(SPAWNING);

let w: World;
afterEach(() => w.cleanup());

const DIFF = "d".repeat(40);
const SHAPE = '{ "raised": [{ "title", "blocking" }], "resolved": ["<fid>"] }';

function runtime(): Runtime {
  return openRuntime({ PATH: process.env.PATH, FLAIWHEEL_REPO: w.repo, FLAIWHEEL_STATE: w.state, FLAIWHEEL_NOW: "2026-12-04T10:05:00.000Z" }, w.repo);
}

/** Plan and start a run of `goal` as the runtime does, and return its out folder. */
function startRun(rt: Runtime, k: number, goal: string, executor: string, workspace: "worktree" | "copy", versions: Record<string, string>): string {
  const run = `issue-1-r${k}`;
  const ctx = issueContext(rt, "issue-1");
  ctx.journal.append("runtime", { kind: "run.planned", data: { run, goal, reason: "due, never produced", rework: false } });
  ctx.journal.append("runtime", {
    kind: "run.started",
    data: { run, goal, executor, harness: "scripted", model: null, workspace, cwd: "/nowhere", versions },
  });
  const out = rt.paths.run(run).out;
  mkdirSync(out, { recursive: true });
  return out;
}

const kinds = (rt: Runtime) => issueContext(rt, "issue-1").journal.entries.map((e) => e.kind);
const end = (rt: Runtime, run: string, ...rest: string[]) => agentCommand(rt, run, "end", { positional: ["ok", ...rest] });
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

describe("end ok refuses a missing or invalid delivered file, writing nothing", () => {
  const cases: Array<[string, string | undefined, string]> = [
    ["missing", undefined, "is missing"],
    ["empty", "", "is not valid JSON"],
    ["not JSON", "{ raised: ", "is not valid JSON"],
    ["the wrong shape", '{"raised": [{"title": "x"}], "resolved": []}', "does not match the shape"],
    ["an unknown fid", '{"raised": [], "resolved": ["F9"]}', "resolves F9, which is not open"],
    ["a title on two lines", '{"raised": [{"title": "a\\nb", "blocking": true}], "resolved": []}', "has a title on more than one line"],
  ];
  for (const [name, content, problem] of cases) {
    test(`findings.json: ${name}`, () => {
      w = makeWorld();
      const rt = runtime();
      const out = startRun(rt, 1, "review", "reviewer", "copy", { $change: DIFF });
      if (content !== undefined) writeFileSync(join(out, "findings.json"), content);
      const before = kinds(rt);
      const r = end(rt, "issue-1-r1");
      expect(r.code).toBe(3);
      expect(r.out).toEqual([]);
      expect(r.err).toEqual([`refused: end ok: ${join(out, "findings.json")} ${problem}; expected ${SHAPE}`]);
      expect(kinds(rt)).toEqual(before);
    });
  }

  test("files: a missing and an empty file; the run goes on and ends once the file is there", () => {
    w = makeWorld();
    const rt = runtime();
    const out = startRun(rt, 1, "spec", "writer", "copy", {});
    const before = kinds(rt);
    let r = end(rt, "issue-1-r1");
    expect(r.code).toBe(3);
    expect(r.err).toEqual([`refused: end ok: ${join(out, "spec.md")} is missing; expected each named file, any content (text, an image, a log)`]);
    writeFileSync(join(out, "spec.md"), "");
    r = end(rt, "issue-1-r1");
    expect(r.err).toEqual([`refused: end ok: ${join(out, "spec.md")} is empty; expected each named file, any content (text, an image, a log)`]);
    expect(kinds(rt)).toEqual(before);

    writeFileSync(join(out, "spec.md"), "# Spec\n");
    writeFileSync(join(out, "other.md"), "not named: ignored\n");
    r = end(rt, "issue-1-r1");
    expect(r.code).toBe(0);
    const entries = issueContext(rt, "issue-1").journal.entries;
    const last = entries.at(-1)!;
    expect(r.out).toEqual([`ended ok (${last.id})`]);
    expect(last).toMatchObject({ kind: "run.ended", author: "agent:issue-1-r1", run: "issue-1-r1", data: { status: "ok", files: { "spec.md": sha("# Spec\n") } } });
  });
});

describe("end ok writes the finding entries, then run.ended", () => {
  test("raised in file order at the run's diff, numbered on; resolved; reply lines; then a second end is refused", () => {
    w = makeWorld();
    const rt = runtime();
    let out = startRun(rt, 1, "review", "reviewer", "copy", { $change: DIFF });
    const first = '{"raised": [{"title": "no newline", "blocking": true}, {"title": "naming", "blocking": false}], "resolved": []}';
    writeFileSync(join(out, "findings.json"), first);
    let r = end(rt, "issue-1-r1", "--note", "x");
    expect(r.code).toBe(0);
    let entries = issueContext(rt, "issue-1").journal.entries;
    const [f1, f2, ended] = entries.slice(-3);
    expect(f1).toMatchObject({ kind: "finding.raised", author: "agent:issue-1-r1", run: "issue-1-r1", data: { fid: "F1", blocking: true, title: "no newline", diff: DIFF } });
    expect(f2).toMatchObject({ kind: "finding.raised", data: { fid: "F2", blocking: false, title: "naming", diff: DIFF } });
    expect(ended).toMatchObject({ kind: "run.ended", data: { status: "ok", files: { "findings.json": sha(first) } } });
    expect(r.out).toEqual([`raised F1 (blocking) at ${DIFF}`, `raised F2 (note) at ${DIFF}`, `ended ok (${ended!.id})`]);

    // the run has ended: no second end
    expect(end(rt, "issue-1-r1").code).toBe(3);

    const DIFF2 = "e".repeat(40);
    out = startRun(rt, 2, "review", "reviewer", "copy", { $change: DIFF2 });
    const second = '{"raised": [{"title": "late", "blocking": true}], "resolved": ["F1", "F1"]}';
    writeFileSync(join(out, "findings.json"), second);
    r = end(rt, "issue-1-r2");
    expect(r.code).toBe(0);
    entries = issueContext(rt, "issue-1").journal.entries;
    const [f3, res, ended2] = entries.slice(-3);
    expect(f3).toMatchObject({ kind: "finding.raised", data: { fid: "F3", blocking: true, title: "late", diff: DIFF2 } });
    expect(res).toMatchObject({ kind: "finding.resolved", author: "agent:issue-1-r2", data: { fid: "F1", diff: DIFF2 } });
    expect(ended2!.kind).toBe("run.ended");
    expect(r.out).toEqual([`raised F3 (blocking) at ${DIFF2}`, `resolved F1 at ${DIFF2}`, `ended ok (${ended2!.id})`]);
  });

  test("a goal that delivers no file ignores what is in out/: no finding entries, no files", () => {
    w = makeWorld();
    const rt = runtime();
    const out = startRun(rt, 1, "code", "coder", "worktree", {});
    writeFileSync(join(out, "findings.json"), '{"raised": [{"title": "x", "blocking": true}], "resolved": []}');
    const r = end(rt, "issue-1-r1");
    expect(r.code).toBe(0);
    const last = issueContext(rt, "issue-1").journal.entries.at(-1)!;
    expect(last.kind).toBe("run.ended");
    expect(last.data).toEqual({ status: "ok" });
    expect(kinds(rt)).not.toContain("finding.raised");
  });
});

/** Once, just before the `nth` append of `kind` by an agent: another writer appends (a tick), so that append conflicts. */
function conflictBefore(kind: string, nth = 1): () => void {
  const original = IssueJournal.prototype.append;
  let seen = 0;
  IssueJournal.prototype.append = function (this: IssueJournal, author, input) {
    if (author.startsWith("agent:") && input.kind === kind && ++seen === nth) {
      new IssueJournal(this.paths, this.issue, this.clock).append("world", { kind: "observed", data: { name: "probe", key: "x", value: 1 } });
    }
    return original.call(this, author, input);
  };
  return () => {
    IssueJournal.prototype.append = original;
  };
}

describe("end ok after a JournalConflict: each entry once, then run.ended", () => {
  const ownEntries = (rt: Runtime, run: string) =>
    issueContext(rt, "issue-1")
      .journal.entries.filter((e) => e.run === run)
      .map((e) => [e.kind, e.kind === "finding.raised" || e.kind === "finding.resolved" ? e.data.fid : e.kind === "run.ended" ? e.data.status : ""]);

  test("a conflict on run.ended after a raise and a resolve: no finding twice, not refused", () => {
    w = makeWorld();
    const rt = runtime();
    let out = startRun(rt, 1, "review", "reviewer", "copy", { $change: DIFF });
    writeFileSync(join(out, "findings.json"), '{"raised": [{"title": "first", "blocking": true}], "resolved": []}');
    expect(end(rt, "issue-1-r1").code).toBe(0);
    out = startRun(rt, 2, "review", "reviewer", "copy", { $change: DIFF });
    writeFileSync(join(out, "findings.json"), '{"raised": [{"title": "second", "blocking": true}], "resolved": ["F1"]}');
    const restore = conflictBefore("run.ended");
    let r;
    try {
      r = end(rt, "issue-1-r2");
    } finally {
      restore();
    }
    expect(r.err).toBeUndefined();
    expect(r.code).toBe(0);
    expect(ownEntries(rt, "issue-1-r2")).toEqual([
      ["finding.raised", "F2"],
      ["finding.resolved", "F1"],
      ["run.ended", "ok"],
    ]);
    const ended = issueContext(rt, "issue-1").journal.entries.at(-1)!;
    expect(r.out).toEqual([`raised F2 (blocking) at ${DIFF}`, `resolved F1 at ${DIFF}`, `ended ok (${ended.id})`]);
  });

  test("a conflict on the second of two finding appends: each finding once, in order, then run.ended", () => {
    w = makeWorld();
    const rt = runtime();
    const out = startRun(rt, 1, "review", "reviewer", "copy", { $change: DIFF });
    writeFileSync(join(out, "findings.json"), '{"raised": [{"title": "one", "blocking": true}, {"title": "two", "blocking": false}], "resolved": []}');
    const restore = conflictBefore("finding.raised", 2);
    let r;
    try {
      r = end(rt, "issue-1-r1");
    } finally {
      restore();
    }
    expect(r.code).toBe(0);
    expect(ownEntries(rt, "issue-1-r1")).toEqual([
      ["finding.raised", "F1"],
      ["finding.raised", "F2"],
      ["run.ended", "ok"],
    ]);
    const titles = issueContext(rt, "issue-1").journal.entries.flatMap((e) => (e.kind === "finding.raised" ? [e.data.title] : []));
    expect(titles).toEqual(["one", "two"]);
  });
});

describe("end waiting and stuck", () => {
  test("end waiting needs a question first; end stuck needs a note", () => {
    w = makeWorld();
    const rt = runtime();
    startRun(rt, 1, "code", "coder", "worktree", {});
    const before = kinds(rt);
    const waiting = agentCommand(rt, "issue-1-r1", "end", { positional: ["waiting"] });
    expect(waiting.code).toBe(3);
    expect(waiting.err).toEqual(["refused: end waiting needs a question first: `flaiwheel question <question>`"]);
    expect(agentCommand(rt, "issue-1-r1", "end", { positional: ["stuck"] }).code).toBe(2);
    expect(kinds(rt)).toEqual(before);

    // the agent's command is `question`; the old `ask` is no command and writes nothing
    const old = agentCommand(rt, "issue-1-r1", "ask", { positional: ["Which", "file?"] });
    expect(old.code).toBe(2);
    expect(old.err).toEqual(["unknown command: ask"]);
    expect(kinds(rt)).toEqual(before);

    const asked = agentCommand(rt, "issue-1-r1", "question", { positional: ["Which", "file?"] });
    expect(asked.code).toBe(0);
    const r = agentCommand(rt, "issue-1-r1", "end", { positional: ["waiting"] });
    expect(r.code).toBe(0);
    expect(issueContext(rt, "issue-1").journal.entries.slice(-2).map((e) => [e.kind, e.data])).toEqual([
      ["question.asked", { question: "Which file?" }],
      ["run.ended", { status: "waiting" }],
    ]);
  });
});
