/** The golden comparison: `…` gaps and inline wildcards, the diff, and known differences tolerated exactly. */
import { describe, expect, test } from "bun:test";
import { alignLines, compareFile, parseKnownDifferences, unifiedDiff } from "../golden/compare.ts";

const ops = (e: string[], a: string[]) => alignLines(e, a).map((d) => `${d.op}${d.text}`);

describe("alignLines", () => {
  test("equal lines match", () => {
    expect(ops(["a", "b"], ["a", "b"])).toEqual([" a", " b"]);
  });
  test("a changed line is a - and a +", () => {
    expect(ops(["a", "b", "c"], ["a", "x", "c"])).toEqual([" a", "-b", "+x", " c"]);
  });
  test("a bare … stands for zero or more lines", () => {
    expect(ops(["a", "…", "d"], ["a", "b", "c", "d"])).toEqual([" a", " b", " c", " d"]);
    expect(ops(["a", "…", "d"], ["a", "d"])).toEqual([" a", " d"]);
    expect(ops(["…  then as story-happy from issue-1:14"], ["x", "y"])).toEqual([" x", " y"]);
  });
  test("an indented … only stands for agent output", () => {
    expect(ops(["  | $ flaiwheel brief", "  |   …", "x"], ["  | $ flaiwheel brief", "  |   # Brief", "  |   ", "x"])).toEqual([
      "   | $ flaiwheel brief",
      "   |   # Brief",
      "   |   ",
      " x",
    ]);
    expect(ops(["  |   …", "x"], ["issue-1:5 runtime y", "x"])).toEqual(["+issue-1:5 runtime y", " x"]);
  });
  test("a paper command line is an anchor: a … never swallows the program's copy of it", () => {
    // GOLDENS 5's shape: the paper leaves out lines the program prints in the next block, without a `…` there.
    const e = ["…  coder", "p1", "", "$ cmd", "[exit 137]"];
    const a = ["b1", "b2", "p1", "", "$ cmd", "x1", "x2", "x3", "x4", "x5", "[exit 137]"];
    expect(ops(e, a)).toEqual([" b1", " b2", " p1", " ", " $ cmd", "+x1", "+x2", "+x3", "+x4", "+x5", " [exit 137]"]);
    // GOLDENS 4's shape: an extra block in the program, before a block whose first paper line is a `…`.
    expect(ops(["w", "", "$ status", "…", "r"], ["w", "", "$ tick", "idle", "", "$ status", "h", "r"])).toEqual([
      " w",
      " ",
      "+$ tick",
      "+idle",
      "+",
      " $ status",
      " h",
      " r",
    ]);
    // a … may still stand for whole blocks the paper leaves out
    expect(ops(["$ a", "…  as before", "z"], ["$ a", "1", "", "$ a", "2", "z"])).toEqual([" $ a", " 1", " ", " $ a", " 2", " z"]);
  });
  test("an inline … stands for any text within the line", () => {
    expect(ops(["  |   tests passed at T1 (…)"], ["  |   tests passed at T1 (log: <tmp>/x.log)"])).toEqual(["   |   tests passed at T1 (log: <tmp>/x.log)"]);
    expect(ops(["tests passed at T1 (…)"], ["tests passed at T2 (log)"])).toEqual(["-tests passed at T1 (…)", "+tests passed at T2 (log)"]);
  });
});

describe("unifiedDiff", () => {
  test("empty when everything matched; hunks with context otherwise", () => {
    expect(unifiedDiff("f", alignLines(["a"], ["a"]))).toBe("");
    const d = unifiedDiff("f", alignLines(["1", "2", "3", "4", "5", "6", "7", "8", "9"], ["1", "2", "3", "4", "5", "6", "7", "8", "X"]), 1);
    expect(d).toBe("--- f (expected, from GOLDENS.md)\n+++ f (actual)\n@@\n 8\n-9\n+X\n");
  });
});

describe("known differences", () => {
  const known = parseKnownDifferences(
    ["# Known differences", "", "## transcript.txt", "- `a b`", "+ `a `c` b`", "Verdict: paper error.", "", "## facts", "- prose, not a line"].join("\n"),
  );
  test("parsed per file, the text between the first and last backtick", () => {
    expect(known).toEqual([
      { file: "transcript.txt", op: "-", text: "a b" },
      { file: "transcript.txt", op: "+", text: "a `c` b" },
    ]);
  });
  test("exactly the listed lines are tolerated", () => {
    const ok = compareFile("transcript.txt", "x\na b\ny\n", "x\na `c` b\ny\n", known);
    expect([ok.unexpected, ok.missing, ok.tolerated.length]).toEqual([[], [], 2]);
    const extra = compareFile("transcript.txt", "x\na b\ny\n", "x\na `c` b\nz\n", known);
    expect(extra.unexpected.map((d) => `${d.op}${d.text}`)).toEqual(["-y", "+z"]);
    const gone = compareFile("transcript.txt", "x\n", "x\n", known);
    expect(gone.missing).toHaveLength(2);
  });
});
