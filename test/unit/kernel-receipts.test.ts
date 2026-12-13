/**
 * Versions (SPEC §5): an action's receipt id is its module's declaration, never an action name in the kernel; what
 * each kind of goal makes; what each `redo-when:` target records.
 */
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { currentVersions, makesOfGoal, readHistory, receiptId, versionKeyText, type Made } from "../../src/kernel/index.ts";
import type { FlatGoal } from "../../src/schema/index.ts";
import { ACTIONS, type ActionModule } from "../../src/vocab/index.ts";
import { Sim, storyGraph } from "../helpers/kernel-sim.ts";

const held = { id: "J7", versions: { $branch: "C1", $main: "B1", $files: "T1" } };

describe("receipt ids come from the action's declaration", () => {
  // SPEC §5: open-pr the head commit it pushed; update-branch the base it merged; the others their action.finished
  const table: [string, string][] = [
    ["open-pr", "C1"],
    ["update-branch", "B1"],
    ["mark-ready", "J7"],
    ["comment", "J7"],
  ];
  for (const [action, id] of table) {
    test(`${action} -> ${id}`, () => {
      expect(receiptId(ACTIONS[action], held)).toBe(id);
    });
  }

  test("every registered action is in the table", () => {
    expect(Object.keys(ACTIONS).sort()).toEqual(table.map(([d]) => d).sort());
  });

  test("an action declaring a version key reads that key", () => {
    const tree: Pick<ActionModule, "receiptVersion"> = { receiptVersion: "$branch" };
    expect(receiptId(tree, { id: "J1", versions: { $branch: "H9" } })).toBe("H9");
  });

  test("a declared key with no version falls back to the entry id", () => {
    expect(receiptId(ACTIONS["open-pr"], { id: "J2", versions: { $main: "B1" } })).toBe("J2");
    expect(receiptId(ACTIONS["update-branch"], { id: "J3" })).toBe("J3");
  });

  test("no declaration, or no module: the entry id", () => {
    expect(receiptId({}, held)).toBe("J7");
    expect(receiptId(undefined, held)).toBe("J7");
  });
});

describe("what a goal makes (SPEC §5, Versions)", () => {
  const g = (x: Partial<FlatGoal> & Pick<FlatGoal, "kind" | "target">): FlatGoal => ({ name: "g", requires: [], redoWhen: [], ...x });
  const table: [string, FlatGoal, string][] = [
    ["$code", g({ kind: "ai", target: "coder", make: ["$code"] }), "code"],
    ["$code and files", g({ kind: "ai", target: "coder", make: ["$code", "notes.md"] }), "code"],
    ["files only", g({ kind: "ai", target: "writer", make: ["pr.md"] }), "text"],
    ["$findings", g({ kind: "ai", target: "reviewer", make: ["$findings"] }), "decision"],
    ["$findings and files", g({ kind: "ai", target: "reviewer", make: ["$findings", "log.txt"] }), "decision"],
    ["check", g({ kind: "check", target: "tests" }), "decision"],
    ["approval", g({ kind: "approval", target: "$owner" }), "decision"],
    ["open-pr", g({ kind: "action", target: "open-pr" }), "receipt"],
    ["update-branch", g({ kind: "action", target: "update-branch" }), "receipt"],
    ["comment", g({ kind: "action", target: "comment" }), "receipt"],
    ["wait", g({ kind: "wait", target: "pr-merged" }), "value"],
  ];
  for (const [label, goal, makes] of table) {
    test(label, () => {
      expect(makesOfGoal(goal)).toBe(makes as never);
    });
  }
});

describe("what each redo-when target records (SPEC §5)", () => {
  function history(branch: Record<string, string | null> | undefined, base: string | undefined) {
    const s = new Sim(storyGraph());
    s.start();
    if (base !== undefined) s.add("observed", "world", { name: "base", key: "main", value: base });
    if (branch) s.add("observed", "world", { name: "branch", key: "story/issue-1", value: branch });
    return readHistory(s.entries);
  }
  const made = (name: string): Made | undefined => (name === "spec" ? { makes: "text", whole: "H1" } : undefined);
  const goal: FlatGoal = { name: "g", kind: "action", target: "mark-ready", requires: [], redoWhen: ["$change", "$files", "$main", "$branch", "spec"] };

  test("$change the diff, $files the tree, $main the base, $branch the head, a goal its own version, keyed as written", () => {
    const h = history({ diff: "D1", tree: "T1", head: "K1" }, "C0");
    expect(currentVersions(goal, h, made)).toEqual({ versions: { $change: "D1", $files: "T1", $main: "C0", $branch: "K1", spec: "H1" }, missing: [] });
  });

  test("what has no version yet is missing: an empty diff has no $change (its tree is still $files), an unobserved base none", () => {
    const h = history({ diff: null, tree: "T0", head: "K0" }, undefined);
    expect(currentVersions(goal, h, () => undefined)).toEqual({ versions: { $files: "T0", $branch: "K0" }, missing: ["$change", "$main", "spec"] });
  });

  test("a stale reason names the code for $change and $files, base, branch, a goal by its name", () => {
    expect(["$change", "$files", "$main", "$branch", "spec"].map(versionKeyText)).toEqual(["code", "code", "base", "branch", "spec"]);
  });
});

describe("src/kernel names no action", () => {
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

  for (const action of Object.keys(ACTIONS)) {
    test(action, () => {
      // as a string literal: an action name the kernel could compare a goal's target with
      const re = new RegExp(`["'\`]${action}["'\`]`);
      const hits = files.filter((f) => re.test(readFileSync(f, "utf8")));
      expect(hits).toEqual([]);
    });
  }
});
