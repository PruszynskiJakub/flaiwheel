import { describe, expect, test } from "bun:test";
import { blockers, unobservedLine } from "../../src/runtime/why.ts";
import type { FlatGoal } from "../../src/schema/index.ts";

const goal = (g: Partial<FlatGoal>): FlatGoal => ({ name: "g", kind: "action", target: "update-branch", requires: [], redoWhen: [], ...g }) as FlatGoal;

describe("why: how a blocker relates to the blocked goal", () => {
  test("a redo-when target with no version yet is `redo-when`, not `after`", () => {
    const g = goal({ name: "up-to-date", requires: ["pr"], redoWhen: ["$main", "$files"] });
    expect(blockers({ goal: g, blockedBy: ["$main"] })).toEqual([{ rel: "redo-when", name: "$main" }]);
    expect(unobservedLine("redo-when", "$main")).toBe("redo-when base: not observed yet");
    expect(unobservedLine("redo-when", "$branch")).toBe("redo-when branch: not observed yet");
  });

  test("requires first; people last is `after`", () => {
    const g = goal({ name: "ok", kind: "approval", target: "$owner", requires: ["code"], redoWhen: ["$change"], peopleLast: ["tests"] });
    expect(blockers({ goal: g, blockedBy: ["code"] })).toEqual([{ rel: "requires", name: "code" }]);
    expect(blockers({ goal: g, blockedBy: ["tests"] })).toEqual([{ rel: "after", name: "tests" }]);
  });
});
