import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  appendEntry,
  JournalConflict,
  JournalCorrupt,
  JournalInvalid,
  JournalLocked,
  JournalTooOld,
  readJournal,
  runGoals,
  type AppendInput,
} from "../../src/journal/index.ts";
import type { Author } from "../../src/schema/index.ts";
import { fixedClock } from "../../src/util/clock.ts";
import { statePaths, type StatePaths } from "../../src/util/fs.ts";
import { makeTmp } from "../helpers/tmp.ts";

const clock = fixedClock("2026-12-04T10:00:00.000Z");
let tmp: ReturnType<typeof makeTmp>;
let paths: StatePaths;

beforeEach(() => {
  tmp = makeTmp();
  paths = statePaths(tmp.dir);
});
afterEach(() => tmp.cleanup());

function append(author: Author, input: AppendInput, expectedHead: number, issue = "issue-1") {
  return appendEntry({ paths, issue, author, input, expectedHead, clock });
}
const observed = (value: number): AppendInput => ({ kind: "observed", data: { name: "test", key: "k", value } });

describe("append", () => {
  test("the writer stamps the envelope; seq equals the line number", () => {
    const a = append("world", observed(1), 0);
    const b = append("owner", { kind: "answered", data: { text: "yes" }, cause: 1 }, 1);
    expect(a).toEqual({
      v: 2, seq: 1, id: "issue-1:1", at: "2026-12-04T10:00:00.000Z", issue: "issue-1", author: "world",
      kind: "observed", data: { name: "test", key: "k", value: 1 },
    });
    expect(b.seq).toBe(2);
    expect(b.cause).toBe(1);
    const lines = readFileSync(paths.journal("issue-1"), "utf8").split("\n");
    expect(lines).toHaveLength(3);
    expect(lines[2]).toBe("");
    expect(readJournal(paths, "issue-1")).toEqual([a, b]);
    expect(existsSync(paths.lock("issue-1"))).toBe(false);
  });

  test("a missing journal reads as empty", () => {
    expect(readJournal(paths, "issue-9")).toEqual([]);
  });

  test("a wrong expected head is a JournalConflict and writes nothing", () => {
    append("world", observed(1), 0);
    expect(() => append("world", observed(2), 0)).toThrow(JournalConflict);
    expect(() => append("world", observed(2), 2)).toThrow(JournalConflict);
    expect(readJournal(paths, "issue-1")).toHaveLength(1);
  });

  test("an invalid entry is refused before writing: wrong author, bad data, stuck without note", () => {
    expect(() => append("owner", observed(1), 0)).toThrow(JournalInvalid);
    expect(() => append("agent:issue-1-r1", { kind: "evidence", data: { goal: "x", ok: true, versions: {}, version: {}, detail: {} } }, 0)).toThrow(JournalInvalid);
    expect(() => append("runtime", { kind: "run.crashed", data: { run: "nope" } } as AppendInput, 0)).toThrow(JournalInvalid);
    expect(() => append("agent:issue-1-r1", { kind: "run.ended", data: { status: "stuck" } }, 0)).toThrow(/stuck run needs a note/);
    expect(existsSync(paths.journal("issue-1"))).toBe(false);
    expect(existsSync(paths.lock("issue-1"))).toBe(false);
  });

  test("runGoals maps each run to the goal it works on", () => {
    append("runtime", { kind: "run.planned", data: { run: "issue-1-r1", goal: "spec", reason: "due, never produced", rework: false } }, 0);
    append("runtime", { kind: "run.planned", data: { run: "issue-1-r2", goal: "spec", reason: "rejected", rework: false, from: "spec-approved" } }, 1);
    append("runtime", { kind: "run.planned", data: { run: "issue-1-r3", goal: "code", reason: "due, never produced", rework: false } }, 2);
    expect([...runGoals(readJournal(paths, "issue-1"))]).toEqual([
      ["issue-1-r1", "spec"],
      ["issue-1-r2", "spec"],
      ["issue-1-r3", "code"],
    ]);
  });

  test("finding entries are valid from any agent run (the findings-goal rule is the entry point's)", () => {
    const input: AppendInput = { kind: "finding.raised", data: { fid: "F1", blocking: true, title: "t", diff: "d" } };
    expect(append("agent:issue-1-r1", input, 0).kind).toBe("finding.raised");
  });

  test("an invalid issue id is refused before any file is touched", () => {
    expect(() => append("world", observed(1), 0, "../../escape")).toThrow(/not an issue id/);
    expect(() => readJournal(paths, "../../escape")).toThrow(/not an issue id/);
    expect(existsSync(join(tmp.dir, "journals"))).toBe(false);
    expect(existsSync(join(tmp.dir, "..", "escape.lock"))).toBe(false);
  });
});

describe("lock", () => {
  test("a held lock fails after 50 retries and is never removed", () => {
    mkdirSync(paths.journals, { recursive: true });
    writeFileSync(paths.lock("issue-1"), "99999\n");
    const t0 = Date.now();
    expect(() => append("world", observed(1), 0)).toThrow(JournalLocked);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(50 * 20 * 0.9);
    expect(existsSync(paths.lock("issue-1"))).toBe(true);
    expect(existsSync(paths.journal("issue-1"))).toBe(false);
  });

  test("two concurrent writers: every entry lands, seq contiguous", async () => {
    const worker = join(import.meta.dir, "..", "helpers", "append-worker.ts");
    const n = 40;
    const procs = ["a", "b"].map((tag) =>
      Bun.spawn(["bun", worker, tmp.dir, "issue-1", String(n), tag], { stdout: "pipe", stderr: "pipe" }),
    );
    const codes = await Promise.all(procs.map((p) => p.exited));
    const errs = await Promise.all(procs.map((p) => new Response(p.stderr).text()));
    expect({ codes, errs }).toEqual({ codes: [0, 0], errs: ["", ""] });
    const entries = readJournal(paths, "issue-1");
    expect(entries).toHaveLength(2 * n);
    expect(entries.map((e) => e.seq)).toEqual(Array.from({ length: 2 * n }, (_, i) => i + 1));
    for (const tag of ["a", "b"]) {
      const values = entries.flatMap((e) => (e.kind === "observed" && e.data.key === tag ? [e.data.value] : []));
      expect(values).toEqual(Array.from({ length: n }, (_, i) => i));
    }
    expect(existsSync(paths.lock("issue-1"))).toBe(false);
  }, 30_000);
});

describe("corrupt journals", () => {
  function expectCorrupt(seq: number, reason: RegExp) {
    let err: unknown;
    try {
      readJournal(paths, "issue-1");
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(JournalCorrupt);
    const c = err as JournalCorrupt;
    expect(c.issue).toBe("issue-1");
    expect(c.seq).toBe(seq);
    expect(c.message).toContain("issue-1");
    expect(c.message).toContain(`seq ${seq}`);
    expect(c.reason).toMatch(reason);
  }

  beforeEach(() => {
    append("world", observed(1), 0);
    append("world", observed(2), 1);
  });

  test("a line that is not JSON", () => {
    appendFileSync(paths.journal("issue-1"), "{oops\n");
    expectCorrupt(3, /not JSON/);
  });

  test("a torn last line", () => {
    appendFileSync(paths.journal("issue-1"), '{"v":2');
    expectCorrupt(3, /torn/);
  });

  test("a line with an unknown key", () => {
    const line = JSON.parse(readFileSync(paths.journal("issue-1"), "utf8").split("\n")[1]!);
    line.data.extra = true;
    const lines = readFileSync(paths.journal("issue-1"), "utf8").split("\n");
    lines[1] = JSON.stringify(line);
    writeFileSync(paths.journal("issue-1"), lines.join("\n"));
    expectCorrupt(2, /extra|Unrecognized/i);
  });

  test("a seq that is not the line number", () => {
    const lines = readFileSync(paths.journal("issue-1"), "utf8").split("\n");
    lines.splice(0, 1); // drop line 1: the old seq 2 is now on line 1
    writeFileSync(paths.journal("issue-1"), lines.join("\n"));
    expectCorrupt(1, /seq 2 on line 1/);
  });

  test("an entry of another issue", () => {
    const e = { v: 2, seq: 3, id: "issue-2:3", at: "2026-12-04T10:00:00.000Z", issue: "issue-2", author: "world", kind: "observed", data: { name: "s", key: "k", value: 1 } };
    appendFileSync(paths.journal("issue-1"), `${JSON.stringify(e)}\n`);
    expectCorrupt(3, /issue issue-2/);
  });

  test("an old-format line (subject envelope) is corrupt: v1 journals are not migrated", () => {
    const e = { v: 2, seq: 3, id: "issue-1:3", at: "2026-12-04T10:00:00.000Z", subject: "issue-1", author: "world", kind: "observed", data: { name: "s", key: "k", value: 1 } };
    appendFileSync(paths.journal("issue-1"), `${JSON.stringify(e)}\n`);
    expectCorrupt(3, /issue|subject/);
  });

  test("a journal an older flaiwheel wrote (v: 1) is refused, naming what to do (SPEC §6)", () => {
    const e = { v: 1, seq: 3, id: "issue-1:3", at: "2026-12-04T10:00:00.000Z", issue: "issue-1", author: "world", kind: "observed", data: { name: "s", key: "k", value: 1 } };
    appendFileSync(paths.journal("issue-1"), `${JSON.stringify(e)}\n`);
    expect(() => readJournal(paths, "issue-1")).toThrow(JournalTooOld);
    expect(() => readJournal(paths, "issue-1")).toThrow("journal written by an older flaiwheel (v1): finish or abandon its issues before upgrading");
    expect(() => append("world", observed(4), 3)).toThrow(JournalTooOld);
  });

  test("an append refuses to write on a corrupt journal", () => {
    appendFileSync(paths.journal("issue-1"), "{oops\n");
    expect(() => append("world", observed(3), 3)).toThrow(JournalCorrupt);
    expect(existsSync(paths.lock("issue-1"))).toBe(false);
  });
});
