/**
 * Fan-out experiment, chunk 4: the writer/slice end check, `validateSlices` (pure), one test per problem the
 * simulator's check finds (docs/wiki/explorations/sim/fanout.mjs), plus the registry that holds it.
 */
import { describe, expect, test } from "bun:test";
import { END_CHECKS, parseSlicesText, validateSlices, type WrittenRow } from "../../src/vocab/capabilities/ends/index.ts";
import { goalModule } from "../../src/vocab/capabilities/goal.ts";
import type { SliceRow } from "../../src/vocab/triggers/child-of.ts";

const row = (id: string, depends_on: string[] = [], replaces?: string): SliceRow & WrittenRow => ({
  id,
  title: id.toUpperCase(),
  depends_on,
  ...(replaces ? { replaces } : {}),
});

describe("validateSlices", () => {
  test("a valid first table has no problems", () => {
    expect(validateSlices([row("s1"), row("s2", ["s1"])], [], [])).toEqual([]);
  });

  test("no slices", () => {
    expect(validateSlices([], [], [])).toEqual(["no slices"]);
  });

  test("a duplicate id", () => {
    expect(validateSlices([row("s1"), row("s1")], [], [])).toEqual(["slice s1: duplicate id"]);
  });

  test("an unknown dependency", () => {
    expect(validateSlices([row("s1", ["s9"])], [], [])).toEqual(["slice s1 depends on s9, which does not exist"]);
  });

  test("a cycle as written", () => {
    expect(validateSlices([row("s1", ["s2"]), row("s2", ["s1"])], [], [])).toEqual(["cycle in depends_on"]);
  });

  test("a cycle only after resolving replacements", () => {
    // s2 was abandoned; s2b replaces it but depends on s3, which depends on s2 (and so, resolved, on s2b)
    const sealed = [row("s1"), row("s2", ["s1"]), row("s3", ["s2"])];
    const table = [...sealed, row("s2b", ["s3"], "s2")];
    expect(validateSlices(table, sealed, ["s2"])).toEqual(["cycle after replacement"]);
  });

  test("a sealed slice removed: sealed slices stay; an abandoned one gets the replaces hint", () => {
    const sealed = [row("s1"), row("s2", ["s1"]), row("s3", ["s2"])];
    expect(validateSlices([row("s1"), row("s3", ["s2"])], sealed, ["s2"])).toContain(
      "slice s2 was removed: sealed slices stay; add a new slice with replaces: s2",
    );
    expect(validateSlices([row("s1"), row("s2", ["s1"])], sealed, [])).toEqual(["slice s3 was removed: sealed slices stay"]);
  });

  test("a sealed slice changed", () => {
    const sealed = [row("s1"), row("s2", ["s1"])];
    expect(validateSlices([row("s1"), { ...row("s2", ["s1"]), title: "Other" }], sealed, [])).toEqual([
      "slice s2 was changed: sealed slices are never edited",
    ]);
    // key order is not a change
    const reordered = { depends_on: ["s1"], title: "S2", id: "s2" } as WrittenRow;
    expect(validateSlices([row("s1"), reordered], sealed, [])).toEqual([]);
  });

  test("replaces of a slice that is not abandoned", () => {
    const sealed = [row("s1"), row("s2", ["s1"])];
    expect(validateSlices([...sealed, row("s2b", ["s1"], "s2")], sealed, [])).toEqual(["slice s2b replaces s2, which is not abandoned"]);
  });

  test("a slice replaced twice", () => {
    const sealed = [row("s1"), row("s2", ["s1"])];
    expect(validateSlices([...sealed, row("s2b", ["s1"], "s2"), row("s2c", ["s1"], "s2")], sealed, ["s2"])).toEqual(["slice s2 is already replaced"]);
    // a sealed replacement counts: s2b already stands for s2
    const resealed = [...sealed, row("s2b", ["s1"], "s2")];
    expect(validateSlices([...resealed, row("s2c", ["s1"], "s2")], resealed, ["s2"])).toEqual(["slice s2 is already replaced"]);
  });

  test("a slice id r<n> is refused (it reads as a run id), as is an id not [a-z][a-z0-9]*", () => {
    expect(validateSlices([row("r2")], [], [])).toEqual(["slice r2: an id r<n> reads as a run id; pick another"]);
    expect(validateSlices([row("S1")], [], [])).toEqual(['slice "S1": an id is a lower-case letter, then letters and digits']);
    expect(validateSlices([row("r2a")], [], [])).toEqual([]);
  });

  test("a valid re-plan is accepted: sealed slices as they were, a replacement for the abandoned one", () => {
    const sealed = [row("s1"), row("s2", ["s1"]), row("s3", ["s2"])];
    expect(validateSlices([...sealed, row("s2b", ["s1"], "s2")], sealed, ["s2"])).toEqual([]);
  });

  test("every problem is listed, not just the first", () => {
    const sealed = [row("s1"), row("s2", ["s1"]), row("s3", ["s2"])];
    const table = [row("s1"), { ...row("s3", ["s2"]), title: "Changed" }, row("s2b", ["s1"])];
    expect(validateSlices(table, sealed, ["s2"])).toEqual([
      "slice s3 depends on s2, which does not exist",
      "slice s2 was removed: sealed slices stay; add a new slice with replaces: s2",
      "slice s3 was changed: sealed slices are never edited",
    ]);
  });
});

describe("slices.json text and the end-check registry", () => {
  test("not JSON, or not the format, is a problem", () => {
    expect(parseSlicesText("{")).toMatchObject({ problems: [expect.stringMatching(/^slices\.json is not JSON: /)] });
    expect(parseSlicesText(JSON.stringify({ slices: [{ id: "s1", depends_on: [] }] }))).toEqual({ problems: [expect.stringMatching(/^slices\.json slices\.0\.title: /)] });
    // depends_on is required, as split's SliceRow requires it: no default the door would then refuse
    expect(parseSlicesText(JSON.stringify({ slices: [{ id: "s1", title: "A" }] }))).toEqual({ problems: [expect.stringMatching(/^slices\.json slices\.0\.depends_on: /)] });
    expect(parseSlicesText(JSON.stringify({ slices: [{ id: "s1", title: "A", depends_on: [] }] }))).toEqual({ table: [{ id: "s1", title: "A", depends_on: [] }] });
  });

  test("writer/slice hashes spec.md and slices.json and checks the table; any other ref hashes spec.md alone", () => {
    expect(Object.keys(END_CHECKS)).toEqual(["slices"]);
    expect(END_CHECKS.slices).toMatchObject({ table: "slices.json", check: validateSlices });
    // experiment: the files and the check are the goal's `with:` (epic.yaml), no longer the ref's
    const slicer = goalModule("writer/slice", { files: ["spec.md", "slices.json"], check: "slices" });
    expect([slicer.textFiles, slicer.endCheck]).toEqual([["spec.md", "slices.json"], "slices"]);
    expect([goalModule("writer", undefined).textFiles, goalModule("writer", undefined).endCheck]).toEqual([["spec.md"], undefined]);
  });
});
