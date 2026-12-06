/**
 * Fan-out experiment, chunk 4 review: the writer/slice end check's IO half over real journals and a real split.
 * `end ok` and split read the same slices.json the same way; a re-plan after split sees the sealed table from the
 * journal and the abandoned slices from the children's journals (fanout-goals §3, §5, scenario `replace`); the text
 * product's several-file layout is the bytes it says.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { SubjectContext } from "../../src/runtime/context.ts";
import { crossDoor } from "../../src/runtime/doors.ts";
import type { DoorRequest } from "../../src/runtime/effects.ts";
import { subjectContext } from "../../src/runtime/repo.ts";
import { fixedClock } from "../../src/util/clock.ts";
import { sha256 } from "../../src/util/hash.ts";
import { endCheckProblems, textProduct } from "../../src/vocab/capabilities/ends/index.io.ts";

/** epic.yaml's spec goal: `with: { files: [spec.md, slices.json], check: slices }` (experiment). */
const SLICER = ["spec.md", "slices.json"];
import { readSlices } from "../../src/vocab/doors/split.io.ts";
import type { SliceRow } from "../../src/vocab/triggers/child-of.ts";
import { makeWorld, type World } from "../helpers/world.ts";

let w: World;
beforeEach(() => (w = makeWorld({ policy: "epic", title: "Big thing", files: { "shared.txt": "base\n" } })));
afterEach(() => w.cleanup());

const clock = fixedClock("2026-12-04T10:00:00.000Z");
const SPEC = "# Big thing\n\nIn slices.\n";
const row = (id: string, depends_on: string[] = [], replaces?: string): SliceRow => ({ id, title: id.toUpperCase(), depends_on, ...(replaces ? { replaces } : {}) });

function writeFiles(slices: string): void {
  const dir = w.ctx.paths.subjectDir("issue-1");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "spec.md"), SPEC);
  writeFileSync(join(dir, "slices.json"), slices);
}
const writeTable = (rows: unknown[]) => writeFiles(JSON.stringify({ slices: rows }, null, 2));

const ctxOf = (subject: string): SubjectContext => subjectContext({ ...w.ctx, clock }, subject);
const splitReq = (n = 1): DoorRequest => ({ door: "split", goal: "split", key: `issue-1/split/${n}`, params: { child: "slice" }, versions: {} });
const close = (subject: string, reason: string) => ctxOf(subject).journal.append("runtime", { kind: "subject.closed", data: { reason } });

describe("end ok and split read the same slices.json", () => {
  test("a row without depends_on: end ok refuses it, and so does split", () => {
    writeTable([
      { id: "s1", title: "A" },
      { id: "s2", title: "B", depends_on: ["s1"] },
    ]);
    const problems = endCheckProblems(w.ctx, SLICER, "slices")!;
    expect(problems).toEqual([expect.stringMatching(/^slices\.json slices\.0\.depends_on: /)]);
    expect(readSlices(w.ctx)).toMatch(/^slices\.json is refused: slices\.0\.depends_on /);
  });

  test("a table end ok passes, split accepts and crosses with", () => {
    writeTable([row("s1"), row("s2", ["s1"])]);
    expect(endCheckProblems(w.ctx, SLICER, "slices")).toEqual([]);
    expect(readSlices(w.ctx)).toEqual([row("s1"), row("s2", ["s1"])]);
    const [, fin] = crossDoor(w.ctx, splitReq());
    expect(fin.data.ok).toBe(true);
  });

  test("an id end ok refuses is not one split would start a child for", () => {
    writeTable([row("S1")]);
    expect(endCheckProblems(w.ctx, SLICER, "slices")).toEqual(['slice "S1": an id is a lower-case letter, then letters and digits']);
    expect(typeof readSlices(w.ctx)).toBe("string");
  });
});

describe("a re-plan after split: the sealed table and the abandoned slices come from the journals", () => {
  beforeEach(() => {
    writeTable([row("s1"), row("s2", ["s1"])]);
    const [, fin] = crossDoor(w.ctx, splitReq());
    expect(fin.data.ok).toBe(true);
  });

  test("the sealed table is the latest ok split's: removing or changing a sealed slice is refused", () => {
    writeTable([{ ...row("s1"), title: "Other" }, row("s3")]);
    expect(endCheckProblems(w.reopen(), SLICER, "slices")).toEqual(["slice s1 was changed: sealed slices are never edited", "slice s2 was removed: sealed slices stay"]);
  });

  test("a child that is still open is not abandoned: replacing its slice is refused", () => {
    writeTable([row("s1"), row("s2", ["s1"]), row("s3", ["s1"], "s2")]);
    expect(endCheckProblems(w.reopen(), SLICER, "slices")).toEqual(["slice s3 replaces s2, which is not abandoned"]);
  });

  test("issue-1-s2 closed abandoned reaches the abandoned set: its replacement passes, a landed child's does not", () => {
    close("issue-1-s2", "abandoned");
    close("issue-1-s1", "landed");
    writeTable([row("s1"), row("s2", ["s1"]), row("s3", ["s1"], "s2")]);
    expect(endCheckProblems(w.reopen(), SLICER, "slices")).toEqual([]);
    // the removal hint names the replacement once the child is abandoned
    writeTable([row("s1")]);
    expect(endCheckProblems(w.reopen(), SLICER, "slices")).toEqual(["slice s2 was removed: sealed slices stay; add a new slice with replaces: s2"]);
    writeTable([row("s1"), row("s2", ["s1"]), row("s4", [], "s1")]);
    expect(endCheckProblems(w.reopen(), SLICER, "slices")).toEqual(["slice s4 replaces s1, which is not abandoned"]);
  });
});

describe("textProduct", () => {
  test("writer/slice hashes `<name>\\n<bytes>\\n<content>` for spec.md then slices.json; writer hashes spec.md's bytes", () => {
    const slices = JSON.stringify({ slices: [row("s1")] });
    writeFiles(slices);
    const layout = `spec.md\n${Buffer.byteLength(SPEC)}\n${SPEC}slices.json\n${Buffer.byteLength(slices)}\n${slices}`;
    expect(textProduct(w.ctx, SLICER)).toEqual({ text: sha256(layout) });
    expect(textProduct(w.ctx, ["spec.md"])).toEqual({ text: sha256(SPEC) });
  });

  test("a declared file not written is named", () => {
    const dir = w.ctx.paths.subjectDir("issue-1");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "spec.md"), SPEC);
    expect(textProduct(w.ctx, SLICER)).toEqual({ missing: "slices.json" });
    expect(endCheckProblems(w.ctx, SLICER, "slices")).toEqual(["slices.json not written"]);
  });
});
