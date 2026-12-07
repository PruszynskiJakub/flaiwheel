/**
 * Versions (SPEC §5): a door's receipt id is its module's declaration, never a door name in the kernel; what each
 * keyword and delivered key makes and how it reads its `on:` targets.
 */
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { receiptId, rulesOf } from "../../src/kernel/index.ts";
import type { FlatGoal } from "../../src/schema/index.ts";
import { DOORS, type DoorModule } from "../../src/vocab/index.ts";

const held = { id: "J7", versions: { head: "C1", base: "B1", tree: "T1" } };

describe("receipt ids come from the door's declaration", () => {
  // SPEC §5: open-pr the head commit it pushed; update-branch the base it merged; the others their door.finished
  const table: [string, string][] = [
    ["open-pr", "C1"],
    ["update-branch", "B1"],
    ["mark-ready", "J7"],
    ["comment", "J7"],
  ];
  for (const [door, id] of table) {
    test(`${door} -> ${id}`, () => {
      expect(receiptId(DOORS[door], held)).toBe(id);
    });
  }

  test("every registered door is in the table", () => {
    expect(Object.keys(DOORS).sort()).toEqual(table.map(([d]) => d).sort());
  });

  test("a door declaring a version key reads that key", () => {
    const tree: Pick<DoorModule, "receiptVersion"> = { receiptVersion: "head" };
    expect(receiptId(tree, { id: "J1", versions: { head: "H9" } })).toBe("H9");
  });

  test("a declared key with no version falls back to the entry id", () => {
    expect(receiptId(DOORS["open-pr"], { id: "J2", versions: { base: "B1" } })).toBe("J2");
    expect(receiptId(DOORS["update-branch"], { id: "J3" })).toBe("J3");
  });

  test("no declaration, or no module: the entry id", () => {
    expect(receiptId({}, held)).toBe("J7");
    expect(receiptId(undefined, held)).toBe("J7");
  });
});

describe("what a goal makes and the version of its on: targets it records (SPEC §5, Versions)", () => {
  const g = (x: Partial<FlatGoal> & Pick<FlatGoal, "keyword" | "target">): FlatGoal => ({ name: "g", on: [], needs: [], source: "test", ...x });
  const table: [string, FlatGoal, string, Record<string, string>, string[]][] = [
    ["commits", g({ keyword: "by", target: "coder", delivers: { commits: true } }), "code", { decision: "whole" }, []],
    ["commits and files", g({ keyword: "by", target: "coder", delivers: { commits: true, files: ["notes.md"] } }), "code", { decision: "whole" }, []],
    ["files only", g({ keyword: "by", target: "writer", delivers: { files: ["pr.md"] } }), "text", { code: "diff" }, []],
    ["findings", g({ keyword: "by", target: "reviewer", delivers: { findings: true } }), "decision", { code: "diff" }, []],
    ["findings and files", g({ keyword: "by", target: "reviewer", delivers: { findings: true, files: ["log.txt"] } }), "decision", { code: "diff" }, []],
    ["check", g({ keyword: "check", target: "tests" }), "decision", { code: "tree" }, []],
    ["approve", g({ keyword: "approve", target: "owner" }), "decision", { code: "diff", text: "hash" }, []],
    ["open-pr", g({ keyword: "door", target: "open-pr" }), "receipt", { text: "hash" }, ["head"]],
    ["update-branch", g({ keyword: "door", target: "update-branch" }), "receipt", { code: "tree" }, ["tree"]],
    ["comment", g({ keyword: "door", target: "comment" }), "receipt", { text: "hash" }, []],
    ["observe", g({ keyword: "observe", target: "pr-merged" }), "value", {}, []],
  ];
  for (const [label, goal, makes, reads, implied] of table) {
    test(label, () => {
      const r = rulesOf(goal);
      expect(r.makes).toBe(makes as never);
      for (const [k, v] of Object.entries(reads)) expect(r.reads[k as keyof typeof r.reads]).toBe(v as never);
      expect([...r.implied]).toEqual(implied as never);
    });
  }
});

describe("src/kernel names no door", () => {
  const KERNEL = resolve(import.meta.dir, "..", "..", "src", "kernel");
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((n) => {
      const p = join(dir, n);
      return statSync(p).isDirectory() ? walk(p) : p.endsWith(".ts") ? [p] : [];
    });
  const files = walk(KERNEL);

  test("there are kernel files to scan", () => {
    expect(files.length).toBeGreaterThan(0);
  });

  for (const door of Object.keys(DOORS)) {
    test(door, () => {
      // as a string literal: a door name the kernel could compare a goal's target with
      const re = new RegExp(`["'\`]${door}["'\`]`);
      const hits = files.filter((f) => re.test(readFileSync(f, "utf8")));
      expect(hits).toEqual([]);
    });
  }
});
