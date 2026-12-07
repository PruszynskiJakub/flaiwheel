/** What an agent goal delivers (SPEC §5, §10.1, §10.2): shapes, refusal lines, finding numbering, hashes, evidence. */
import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FlatGoal } from "../../src/schema/index.ts";
import {
  checkDelivered,
  codeEvidence,
  DELIVERED,
  deliveredFiles,
  deliveredOf,
  deliveredRules,
  findingsEntries,
  findingsEvidence,
  howToEndOf,
  makesOf,
  nextFid,
  outputsOf,
  parseFindings,
  refusalLine,
  textEvidence,
  workspaceOf,
} from "../../src/vocab/delivered/index.ts";
import { readDelivered, sha256Hex, textHash } from "../../src/vocab/delivered/index.io.ts";

const goal = (name: string, delivers: FlatGoal["delivers"], on: string[] = []): FlatGoal => ({
  name,
  keyword: "by",
  target: name === "code" ? "coder" : name === "review" ? "reviewer" : "writer",
  delivers,
  on,
  needs: [],
  source: "built-in pr-delivery",
});

const code = goal("code", { commits: true });
const review = goal("review", { findings: true }, ["code"]);
const spec = goal("spec", { files: ["spec.md"] });
const description = goal("description", { files: ["pr.md"] }, ["code"]);
const answer = goal("answer", { files: ["comment.md"] });

const enc = (s: string) => new TextEncoder().encode(s);
const none = { openFids: new Set<string>() };
const OUT = "<state>/runs/issue-1-r3/out";
const refusals = (g: FlatGoal, files: Record<string, Uint8Array | undefined>, open: string[] = []) =>
  checkDelivered(g, files, { openFids: new Set(open) }).map((p) => refusalLine(`${OUT}/${p.file}`, p));

const sha = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex");

describe("what a goal delivers decides what it makes and where it runs (SPEC §5, §10.1)", () => {
  test("commits: code in the worktree; findings: a decision in a copy; files only: text in a copy", () => {
    expect([makesOf(code), workspaceOf(code)]).toEqual(["code", "worktree"]);
    expect([makesOf(review), workspaceOf(review)]).toEqual(["decision", "copy"]);
    expect([makesOf(spec), workspaceOf(spec)]).toEqual(["text", "copy"]);
  });

  test("beside commits or findings, files are delivered too, and the version is the other module's", () => {
    const both = goal("code", { commits: true, files: ["notes.md"] });
    expect(deliveredOf(both).map((m) => m.key)).toEqual(["commits", "files"]);
    expect(makesOf(both)).toBe("code");
    expect(workspaceOf(both)).toBe("worktree");
    expect(deliveredRules(both)).toEqual({ makes: "code", reads: { decision: "whole", text: "whole" } });
    const judged = goal("review", { findings: true, files: ["report.md"] });
    expect(deliveredFiles(judged)).toEqual(["findings.json", "report.md"]);
    expect(makesOf(judged)).toBe("decision");
    expect(deliveredFiles(code)).toEqual([]);
  });
});

describe("Outputs and How to end (SPEC §10.2)", () => {
  test("findings.json: its shape and rule, as the brief's example writes them", () => {
    expect(outputsOf(review)).toEqual([
      '- findings.json: what you raised and resolved at this diff: {"raised": [{"title": "<one line>", "blocking": true}], "resolved": ["F1"]}; lists may be empty. You pass if no blocking finding is open after it.',
    ]);
    expect(howToEndOf(review, ["tests"])).toBe("When findings.json is written: `flaiwheel end ok --note '<what you checked>'`.");
  });

  test("files: one line each, in plain words for pr.md and comment.md", () => {
    expect(outputsOf(description)).toEqual(["- pr.md: the PR body, plain text"]);
    expect(outputsOf(answer)).toEqual(["- comment.md: plain text, posted as one comment on the issue"]);
    expect(outputsOf(goal("x", { files: ["a.log", "b.png"] }))).toEqual(["- a.log: any content (text, an image, a log)", "- b.png: any content (text, an image, a log)"]);
    expect(howToEndOf(spec, [])).toBe("When spec.md is written: `flaiwheel end ok --note '<what you wrote>'`.");
    expect(howToEndOf(goal("x", { files: ["a", "b", "c"] }), [])).toBe("When a, b and c are written: `flaiwheel end ok --note '<what you wrote>'`.");
  });

  test("commits: no Outputs; commit, run the checks, then end", () => {
    expect(outputsOf(code)).toEqual([]);
    expect(howToEndOf(code, ["tests"])).toBe(
      "Commit your work in the worktree (`git add -A && git commit -m '<what and why>'`), then `flaiwheel check tests`: uncommitted files are not checked and not reviewed. Then `flaiwheel end ok --note '<what you did>'`.",
    );
    expect(howToEndOf(goal("code", { commits: true, files: ["notes.md"] }), [])).toBe(
      "Commit your work in the worktree (`git add -A && git commit -m '<what and why>'`): uncommitted files are not checked and not reviewed. Write notes.md to $FLAIWHEEL_OUT. Then `flaiwheel end ok --note '<what you did>'`.",
    );
    expect(DELIVERED.commits.yourPart(code, ["tests"])).toBe("commit, then `flaiwheel check tests`, then `flaiwheel end ok`");
  });
});

describe("end ok refusals, one line per problem (SPEC §10.1)", () => {
  const SHAPE = '{ "raised": [{ "title", "blocking" }], "resolved": ["<fid>"] }';

  test("findings.json missing, not JSON, not the shape", () => {
    expect(refusals(review, {})).toEqual([`refused: end ok: ${OUT}/findings.json is missing; expected ${SHAPE}`]);
    expect(refusals(review, { "findings.json": enc("{") })).toEqual([`refused: end ok: ${OUT}/findings.json is not valid JSON; expected ${SHAPE}`]);
    expect(refusals(review, { "findings.json": enc("") })).toEqual([`refused: end ok: ${OUT}/findings.json is not valid JSON; expected ${SHAPE}`]);
    for (const bad of ['{"raised": []}', '{"raised": [{"title": "x"}], "resolved": []}', '{"raised": [], "resolved": [], "extra": 1}', '{"raised": [{"title": "", "blocking": true}], "resolved": []}', "[]"]) {
      expect(refusals(review, { "findings.json": enc(bad) })).toEqual([`refused: end ok: ${OUT}/findings.json does not match the shape; expected ${SHAPE}`]);
    }
  });

  test("a resolved id that is not open, and a title on more than one line, each a line", () => {
    const text = '{"raised": [{"title": "a\\nb", "blocking": true}], "resolved": ["F1", "F9", "F9"]}';
    expect(refusals(review, { "findings.json": enc(text) }, ["F1"])).toEqual([
      `refused: end ok: ${OUT}/findings.json has a title on more than one line; expected ${SHAPE}`,
      `refused: end ok: ${OUT}/findings.json resolves F9, which is not open; expected ${SHAPE}`,
    ]);
  });

  test("a valid file, empty lists included, passes", () => {
    expect(refusals(review, { "findings.json": enc('{"raised": [], "resolved": []}') })).toEqual([]);
    expect(refusals(review, { "findings.json": enc('{"raised":[{"title":"t","blocking":false}],"resolved":["F2"]}') }, ["F2"])).toEqual([]);
  });

  test("files: missing and empty, in order; any content otherwise", () => {
    const g = goal("x", { files: ["a.md", "b.md", "c.bin"] });
    expect(refusals(g, { "b.md": new Uint8Array(0), "c.bin": new Uint8Array([0, 1]) })).toEqual([
      `refused: end ok: ${OUT}/a.md is missing; expected each named file, any content (text, an image, a log)`,
      `refused: end ok: ${OUT}/b.md is empty; expected each named file, any content (text, an image, a log)`,
    ]);
  });

  test("commits checks no file, and a file the goal doesn't name is never read", () => {
    expect(checkDelivered(code, { "findings.json": enc('{"raised":[],"resolved":["F1"]}') }, none)).toEqual([]);
    expect(checkDelivered(spec, { "spec.md": enc("x"), "findings.json": enc("{") }, none)).toEqual([]);
  });
});

describe("findings become entries (SPEC §5, §6)", () => {
  test("raised are numbered F<n> after the highest in the journal, then resolved, all at the run's diff", () => {
    const parsed = parseFindings(enc('{"raised": [{"title": "one", "blocking": true}, {"title": "two", "blocking": false}], "resolved": ["F2", "F2"]}'), new Set(["F2"]));
    if (!parsed.ok) throw new Error("expected a valid file");
    const n = nextFid(["F1", "F2", "F10", "x"]);
    expect(n).toBe(11);
    expect(findingsEntries(parsed.value, { nextFid: n, diff: "D2", open: new Set(["F2"]) })).toEqual([
      { kind: "finding.raised", data: { fid: "F11", blocking: true, title: "one", diff: "D2" } },
      { kind: "finding.raised", data: { fid: "F12", blocking: false, title: "two", diff: "D2" } },
      { kind: "finding.resolved", data: { fid: "F2", diff: "D2" } },
    ]);
    expect(nextFid([])).toBe(1);
  });
});

describe("evidence (SPEC §7.4)", () => {
  test("a decision: ok iff no blocking finding is open after it", () => {
    expect(findingsEvidence([], "D1")).toEqual({ ok: true, version: {}, detail: { open: [], diff: "D1" } });
    const failed = findingsEvidence(["F1"], "D1");
    expect(failed).toEqual({ ok: false, version: {}, detail: { open: ["F1"], diff: "D1" } });
    expect(DELIVERED.findings.evidenceText(findingsEvidence([], "D1"))).toBe("diff D1, 0 open findings");
    expect(DELIVERED.findings.evidenceText(failed)).toBe("diff D1, 1 open blocking finding: F1");
    expect(DELIVERED.findings.evidenceText(findingsEvidence(["F1", "F2"], "D1"))).toBe("diff D1, 2 open blocking findings: F1, F2");
  });

  test("code: the branch's diff and tree, or failed nothing committed", () => {
    expect(codeEvidence({ diff: "D1", tree: "T1" })).toEqual({ ok: true, version: { diff: "D1", tree: "T1" }, detail: {} });
    expect(codeEvidence({ diff: null, tree: "T0" })).toEqual({ ok: false, version: {}, detail: { summary: "nothing committed" } });
    expect(codeEvidence(undefined).ok).toBe(false);
    expect(DELIVERED.commits.evidenceText(codeEvidence({ diff: "D2", tree: "T2" }))).toBe("D2 T2");
    expect(DELIVERED.commits.evidenceText(codeEvidence(undefined))).toBe("nothing committed");
  });

  test("text: the hash of its files", () => {
    expect(textEvidence("H1")).toEqual({ ok: true, version: { text: "H1" }, detail: {} });
    expect(DELIVERED.files.evidenceText(textEvidence("H1"))).toBe("text H1");
  });
});

describe("reading and hashing delivered files (IO half)", () => {
  test("one file is its bytes' sha256; several hash <name>\\n<length>\\n<bytes> each, in order", () => {
    const a = enc("spec\n");
    const b = enc("é\n");
    expect(sha256Hex(a)).toBe(sha(a));
    expect(textHash([["spec.md", a]])).toBe(sha(a));
    const expected = sha(Buffer.concat([Buffer.from("spec.md\n5\n"), a, Buffer.from(`b.md\n${b.length}\n`), b]));
    expect(b.length).toBe(3);
    expect(textHash([["spec.md", a], ["b.md", b]])).toBe(expected);
    expect(textHash([["b.md", b], ["spec.md", a]])).not.toBe(expected);
  });

  test("readDelivered: the named files' bytes; a missing one is undefined; others are never read", () => {
    const dir = mkdtempSync(join(tmpdir(), "flaiwheel-out-"));
    try {
      writeFileSync(join(dir, "pr.md"), "body\n");
      writeFileSync(join(dir, "other.txt"), "x");
      mkdirSync(join(dir, "spec.md"));
      const r = readDelivered(dir, ["pr.md", "missing.md", "spec.md"]);
      expect(Object.keys(r)).toEqual(["pr.md", "missing.md", "spec.md"]);
      expect(new TextDecoder().decode(r["pr.md"])).toBe("body\n");
      expect(r["missing.md"]).toBeUndefined();
      expect(r["spec.md"]).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
