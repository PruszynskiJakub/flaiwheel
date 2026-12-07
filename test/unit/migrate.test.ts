import { describe, expect, test } from "bun:test";
import { graphDiff } from "../../src/runtime/migrate.ts";
import { graphOf, load } from "../helpers/load.ts";

const SECOND_REVIEW = `policy: story
extends: story
goals:
  second-review: { by: reviewer, findings: true, on: code, needs: [tests], rework: code }
  pr: { door: open-pr, on: description, needs: [review, second-review], rework: code }
`;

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
    const next = graphOf(load({ policies: { "story.yaml": "policy: story\nextends: story\nwithout: [comments]\nlimits: { rework: 1 }\n" } }), "story");
    const d = graphDiff(pinned, next);
    expect(d[0]).toBe("- comments");
    expect(d).toContain("limits changed");
    expect(d.some((x) => x.startsWith("~"))).toBe(false);
  });

  test("the pin as the journal holds it (JSON) is the same graph", () => {
    expect(graphDiff(JSON.parse(JSON.stringify(pinned)), graphOf(load(), "story"))).toEqual([]);
  });

  test("starts, the policy if, goal order, sources and a goal's source alone also differ, so migrate writes", () => {
    const next = graphOf(load(), "story");
    expect(graphDiff(pinned, { ...next, starts: { issue: { labels: ["other"] } } } as typeof next)).toEqual(["starts changed"]);
    expect(graphDiff(pinned, { ...next, if: ["labels(x)"] })).toEqual(["if changed"]);
    expect(graphDiff(pinned, { ...next, goals: [...next.goals].reverse() })).toEqual(["order changed"]);
    expect(graphDiff(pinned, { ...next, sources: [...next.sources, "elsewhere.yaml"] })).toEqual(["sources changed"]);
    // a goal a home policy names is its own whole: from another file, it changed
    expect(graphDiff(pinned, { ...next, goals: next.goals.map((g, i) => (i === 0 ? { ...g, source: "moved.yaml" } : g)) })).toEqual(["spec changed"]);
  });
});
