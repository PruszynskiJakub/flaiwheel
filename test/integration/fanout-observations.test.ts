/**
 * Fan-out experiment, chunk 2 (fanout-goals §2, §4.4): the child-of trigger's base and end rule, and the
 * deps-merged, children-merged and integrated-tree sensors, over real git and real journals.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readJournal } from "../../src/journal/index.ts";
import { pinnedGraph } from "../../src/kernel/index.ts";
import type { SubjectContext } from "../../src/runtime/context.ts";
import type { Runtime } from "../../src/runtime/repo.ts";
import { baseSensor } from "../../src/runtime/sensors.ts";
import { Tick, tick } from "../../src/runtime/tick.ts";
import type { EntryOf } from "../../src/schema/index.ts";
import { fixedClock } from "../../src/util/clock.ts";
import { revParse } from "../../src/util/git.ts";
import { OBSERVATION_SENSORS } from "../../src/vocab/observations/index.io.ts";
import { OBSERVATIONS } from "../../src/vocab/index.ts";
import type { SliceRow } from "../../src/vocab/triggers/child-of.ts";
import { load } from "../helpers/load.ts";
import { makeChild, makeWorld, type World } from "../helpers/world.ts";

let w: World;
beforeEach(() => (w = makeWorld()));
afterEach(() => w.cleanup());

const row = (id: string, depends_on: string[] = [], replaces?: string): SliceRow => ({ id, title: id.toUpperCase(), depends_on, ...(replaces ? { replaces } : {}) });

/** story/issue-1 with one commit of its own, pushed: the parent's branch the children are based on. */
function pushStory(files: Record<string, string> = { "a.txt": "a\n" }): string {
  w.build(files);
  w.remote.push("story/issue-1");
  return w.branchHead();
}

function close(ctx: SubjectContext, reason: string): void {
  ctx.journal.append("runtime", { kind: "subject.closed", data: { reason } });
}

function runtime(): Runtime {
  return { repo: w.repo, paths: w.ctx.paths, config: w.ctx.config, tracker: w.tracker, forge: w.forge, remote: w.remote, env: {}, clock: fixedClock("2026-12-04T11:00:00.000Z"), load: load() };
}

function split(table: SliceRow[], n = 1): void {
  w.ctx.journal.append("runtime", {
    kind: "door.finished",
    data: { door: "split", goal: "split", key: `issue-1/split/${n}`, ok: true, result: { table, made: table.map((r) => r.id) }, replayed: false, versions: {} },
  });
}

const sense = (name: string, ctx: SubjectContext) => OBSERVATION_SENSORS[name]!(ctx);
const stateOf = (name: string, ctx: SubjectContext) => OBSERVATIONS[name]!.state(sense(name, ctx)!.value);

test("subjectContext of issue-1-s1 has base story/issue-1; its base sensor fetches story/issue-1 from the remote", () => {
  const head = pushStory();
  const s1 = makeChild(w, row("s1"));
  expect(s1.config.base).toBe("story/issue-1");
  expect(w.ctx.config.base).toBe("main");
  expect(baseSensor(s1)).toEqual({ sensor: "base", key: "story/issue-1", value: head });
  expect(revParse(w.repo, "refs/remotes/origin/story/issue-1")).toBe(head);
});

describe("deps-merged", () => {
  test("a child journal closed landed makes deps-merged of its dependant hold; abandoned leaves it pending", () => {
    const table = [row("s1"), row("s2", ["s1"]), row("s3", ["s4"]), row("s4")];
    const s1 = makeChild(w, table[0]!, table);
    const s2 = makeChild(w, table[1]!, table);
    const s3 = makeChild(w, table[2]!, table);
    const s4 = makeChild(w, table[3]!, table);
    expect(sense("deps-merged", s2)).toEqual({ sensor: "deps-merged", key: "issue-1", value: { needs: ["s1"], covered: [] } });
    expect(stateOf("deps-merged", s2)).toBe("pending");
    expect(stateOf("deps-merged", s1)).toBe("holds"); // no dependencies
    close(s1, "landed");
    close(s4, "abandoned");
    expect(sense("deps-merged", s2)!.value).toEqual({ needs: ["s1"], covered: ["s1"] });
    expect(stateOf("deps-merged", s2)).toBe("holds");
    expect(stateOf("deps-merged", s3)).toBe("pending");
  });

  test("deps covered through replaces: s2b replaces s2, s3 depends on s2, s2b landed → holds", () => {
    const first = [row("s1"), row("s2", ["s1"]), row("s3", ["s2"])];
    const s1 = makeChild(w, first[0]!, first);
    const s2 = makeChild(w, first[1]!, first);
    const s3 = makeChild(w, first[2]!, first);
    split(first, 1);
    close(s1, "landed");
    close(s2, "abandoned");
    expect(stateOf("deps-merged", s3)).toBe("pending");
    const second = [...first, row("s2b", ["s1"], "s2")];
    split(second, 2);
    const s2b = makeChild(w, second[3]!, second);
    expect(stateOf("deps-merged", s2b)).toBe("holds");
    expect(stateOf("deps-merged", s3)).toBe("pending");
    close(s2b, "landed");
    // s3's own relation still holds the first table: the parent's latest split says s2b stands for s2
    expect(sense("deps-merged", s3)!.value).toEqual({ needs: ["s2"], covered: ["s2"] });
    expect(stateOf("deps-merged", s3)).toBe("holds");
  });
});

test("children-merged over a hand-written split door.finished table: holds, pending, failed", () => {
  expect(sense("children-merged", w.ctx)).toBeUndefined(); // no split yet
  const table = [row("s1"), row("s2", ["s1"])];
  const s1 = makeChild(w, table[0]!, table);
  split(table);
  // s2 has no journal yet: open
  expect(sense("children-merged", w.ctx)).toEqual({ sensor: "children-merged", key: "issue-1", value: { merged: [], open: ["s1", "s2"], abandoned: [] } });
  expect(stateOf("children-merged", w.ctx)).toBe("pending");
  close(s1, "landed");
  const s2 = makeChild(w, table[1]!, table);
  close(s2, "landed");
  expect(sense("children-merged", w.ctx)!.value).toEqual({ merged: ["s1", "s2"], open: [], abandoned: [] });
  expect(stateOf("children-merged", w.ctx)).toBe("holds");
  const more = [...table, row("s3", ["s2"])];
  split(more, 2);
  const s3 = makeChild(w, more[2]!, more);
  close(s3, "abandoned");
  expect(sense("children-merged", w.ctx)!.value).toEqual({ merged: ["s1", "s2"], open: [], abandoned: ["s3"] });
  expect(stateOf("children-merged", w.ctx)).toBe("failed");
  // replaced: s3b stands for s3, which leaves the count
  split([...more, row("s3b", ["s2"], "s3")], 3);
  expect(sense("children-merged", w.ctx)!.value).toEqual({ merged: ["s1", "s2"], open: ["s3b"], abandoned: [] });
});

test("integrated-tree reads story/issue-1 local head after a commit", () => {
  expect(sense("integrated-tree", w.ctx)).toEqual({ sensor: "integrated-tree", key: "story/issue-1", value: { diff: null, tree: null, head: null } });
  expect(stateOf("integrated-tree", w.ctx)).toBe("pending");
  const tree = w.build({ "a.txt": "a\n" });
  const v = sense("integrated-tree", w.ctx)!.value as { diff: string | null; tree: string; head: string };
  expect(v.tree).toBe(tree);
  expect(v.head).toBe(w.branchHead());
  expect(v.diff).toEqual(expect.any(String));
  expect(stateOf("integrated-tree", w.ctx)).toBe("holds");
});

test("settle refresh re-reads a story/* base: push to story/issue-1 between two refresh calls → second refresh writes a new observed base for issue-1-s1, none for issue-1 whose base is main", () => {
  const first = pushStory();
  makeChild(w, row("s1"));
  const t = new Tick(runtime(), () => {});
  try {
    const parent = t.subject("issue-1")!;
    const child = t.subject("issue-1-s1")!;
    const bases = (ctx: SubjectContext) =>
      ctx.journal.entries.filter((e): e is EntryOf<"observed"> => e.kind === "observed" && e.data.sensor === "base").map((e) => [e.data.key, e.data.value]);
    t.refresh(parent, pinnedGraph(parent.journal.entries)!);
    t.refresh(child, pinnedGraph(child.journal.entries)!);
    expect(bases(child)).toEqual([["story/issue-1", first]]);
    const second = pushStory({ "b.txt": "b\n" });
    t.refresh(parent, pinnedGraph(parent.journal.entries)!);
    t.refresh(child, pinnedGraph(child.journal.entries)!);
    expect(bases(child)).toEqual([
      ["story/issue-1", first],
      ["story/issue-1", second],
    ]);
    expect(bases(parent)).toEqual([]);
  } finally {
    t.release();
  }
});

test("end rule: parent closed abandoned → next tick closes issue-1-s1 abandoned with the parent named; parent closed merged → child untouched", async () => {
  pushStory();
  makeChild(w, row("s1"));
  close(w.ctx, "abandoned");
  await tick(runtime(), () => {});
  const last = readJournal(w.ctx.paths, "issue-1-s1").at(-1)!;
  expect(last).toMatchObject({ author: "runtime", kind: "subject.closed", data: { reason: "abandoned" }, note: "parent issue-1 closed abandoned" });

  // merged: the reconcile (where the end rule runs) leaves the child open
  w.cleanup();
  w = makeWorld();
  pushStory();
  makeChild(w, row("s1"));
  close(w.ctx, "merged");
  const t = new Tick(runtime(), () => {});
  try {
    const child = t.subject("issue-1-s1")!;
    const before = child.journal.entries.length;
    expect(t.endByTrigger(child)).toBe(false);
    t.reconcile(child);
    expect(child.journal.entries.length).toBe(before);
    expect(child.journal.entries.some((e) => e.kind === "subject.closed")).toBe(false);
  } finally {
    t.release();
  }
}, 60_000);
