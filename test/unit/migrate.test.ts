import { describe, expect, test } from "bun:test";
import { graphDiff } from "../../src/runtime/migrate.ts";
import { editedCopy, graphOf, load } from "../helpers/load.ts";

const SECOND_REVIEW = editedCopy("story", {
  goals: {
    "second-review": "{ make: $findings, by: reviewer, requires: [tests], redo-when: $change, if-fails: code }",
    pr: "{ act: $open-pr, requires: [description, second-review], redo-when: [description, $branch], if-fails: code }",
  },
});

describe("policy migrate: how the pin differs (GOLDENS 16)", () => {
  const pinned = graphOf(load(), "story");

  test("a home policy adding a second review before pr", () => {
    const next = graphOf(load({ policies: { "story.yaml": SECOND_REVIEW } }), "story");
    expect(graphDiff(pinned, next)).toEqual(["+ second-review", "pr changed"]);
  });

  test("the same graph differs in nothing", () => {
    expect(graphDiff(pinned, graphOf(load(), "story"))).toEqual([]);
  });

  test("a removed goal, and limits", () => {
    const text = editedCopy("story", {
      goals: { comments: null, ready: "{ act: $mark-ready, requires: [ready-approved, up-to-date] }" },
      limits: "{ rework: 1, time: 60m, wait: 3d }",
    });
    const next = graphOf(load({ policies: { "story.yaml": text } }), "story");
    const d = graphDiff(pinned, next);
    expect(d[0]).toBe("- comments");
    expect(d).toContain("limits changed");
    expect(d.some((x) => x.startsWith("~"))).toBe(false);
  });

  test("a goal whose requires: only loses a removed goal is changed: what the file says of a goal is its own", () => {
    const text = editedCopy("story", { goals: { comments: null, ready: "{ act: $mark-ready, requires: [ready-approved, up-to-date] }" } });
    const next = graphOf(load({ policies: { "story.yaml": text } }), "story");
    expect(graphDiff(pinned, next)).toEqual(["- comments", "ready changed"]);
  });

  test("the pin as the journal holds it (JSON) is the same graph", () => {
    expect(graphDiff(JSON.parse(JSON.stringify(pinned)), graphOf(load(), "story"))).toEqual([]);
  });

  test("starts, goal order and the source file alone also differ, so migrate writes", () => {
    const next = graphOf(load(), "story");
    expect(graphDiff(pinned, { ...next, starts: { issue: { labels: ["other"] } } } as typeof next)).toEqual(["starts changed"]);
    expect(graphDiff(pinned, { ...next, goals: [...next.goals].reverse() })).toEqual(["order changed"]);
    expect(graphDiff(pinned, { ...next, source: ".flaiwheel/policies/story.yaml" })).toEqual(["sources changed"]);
  });
});
