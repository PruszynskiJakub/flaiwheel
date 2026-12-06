import { describe, expect, test } from "bun:test";
import {
  APPROVE_RULES,
  CAPABILITY_MODULES,
  CHECK_RULES,
  DOORS,
  doorKey,
  END_CHECKS,
  globMatch,
  OBSERVATIONS,
  PREDICATES,
  TRIGGERS,
} from "../../src/vocab/index.ts";
import { CAPABILITIES } from "../../src/schema/index.ts";
import { childStatus } from "../../src/vocab/observations/children-merged.ts";
import { coveredDeps } from "../../src/vocab/observations/deps-merged.ts";
import { explainPolicy } from "../../src/loader/explain.ts";
import { load } from "../helpers/load.ts";

const issue = (labels: string[], assignee: string | null = "you") => ({ number: 1, title: "t", labels, assignee });

describe("registries", () => {
  test("hold exactly the v1 entries, plus the fan-out experiment's", () => {
    expect(Object.keys(TRIGGERS)).toEqual(["issue", "child-of"]);
    expect(Object.keys(CAPABILITY_MODULES).sort()).toEqual([...CAPABILITIES].sort());
    expect(Object.keys(DOORS)).toEqual(["open-pr", "update-branch", "mark-ready", "label", "split", "merge-into-parent"]);
    expect(Object.keys(OBSERVATIONS)).toEqual(["pr-merged", "pr-comments-resolved", "deps-merged", "children-merged", "integrated-tree"]);
    expect(Object.keys(PREDICATES).sort()).toEqual(["extends", "labels", "only-paths", "paths", "policy", "size"]);
  });

  test("end checks: keyed by a capability ref with a skill; a table check reads one of its files", () => {
    expect(Object.keys(END_CHECKS)).toEqual(["writer/slice", "writer/pr"]);
    for (const [ref, e] of Object.entries(END_CHECKS)) {
      const [cap, skill] = ref.split("/");
      expect(CAPABILITIES as readonly string[]).toContain(cap!);
      expect(skill).toBeTruthy();
      expect(e.files.length).toBeGreaterThan(0);
      expect(e.table === undefined).toBe(e.check === undefined);
      if (e.table !== undefined) expect(e.files).toContain(e.table);
    }
    expect(END_CHECKS["writer/slice"]!.files[0]).toBe("spec.md");
    expect(END_CHECKS["writer/pr"]!.files).toEqual(["pr.md"]);
  });

  test("each entry's name is its registry key", () => {
    for (const reg of [TRIGGERS, CAPABILITY_MODULES, DOORS, OBSERVATIONS, PREDICATES] as Record<string, { name: string }>[]) {
      for (const [k, m] of Object.entries(reg)) expect(m.name).toBe(k);
    }
  });
});

describe("capabilities", () => {
  test("products, runners and views follow SPEC §5 and §10.1", () => {
    expect(CAPABILITY_MODULES.builder).toMatchObject({ product: "code", runner: "worktree", readOnly: false, reads: { decision: "whole", text: "whole" } });
    expect(CAPABILITY_MODULES.writer).toMatchObject({ product: "text", runner: "subject-folder", reads: {} });
    expect(CAPABILITY_MODULES.judge).toMatchObject({ product: "decision", runner: "snapshot", readOnly: true, reads: { code: "diff" } });
    expect(CAPABILITY_MODULES.decider).toMatchObject({ product: "decision", runner: "subject-folder", reads: {} });
    expect(CHECK_RULES.reads).toEqual({ code: "tree" });
    expect(APPROVE_RULES.reads).toEqual({ code: "diff", text: "hash" });
  });
});

describe("doors", () => {
  test("key is <subject>/<goal>/<n>", () => {
    expect(doorKey("issue-1", "pr", 2)).toBe("issue-1/pr/2");
  });

  test("open-pr takes with.wall; the others take no params", () => {
    expect(DOORS["open-pr"]!.params.safeParse({ wall: ["INTERNAL-ONLY"] }).success).toBe(true);
    expect(DOORS["open-pr"]!.params.safeParse({ walls: ["x"] }).success).toBe(false);
    for (const d of ["update-branch", "mark-ready", "label", "merge-into-parent"]) {
      expect(DOORS[d]!.params.safeParse({}).success).toBe(true);
      expect(DOORS[d]!.params.safeParse({ x: 1 }).success).toBe(false);
    }
  });

  test("implied versions, worktree and products", () => {
    expect(DOORS["open-pr"]).toMatchObject({ implied: ["head"], touchesWorktree: false, product: "receipt" });
    expect(DOORS["update-branch"]).toMatchObject({ implied: ["tree"], touchesWorktree: true, readsBase: true, reads: { code: "tree" } });
    expect(DOORS["mark-ready"]!.implied).toBeUndefined();
    expect(DOORS.label!.reads).toEqual({ decision: "whole" });
  });

  test("split takes with.child (a policy name) and makes a receipt; merge-into-parent implies the tree (fan-out)", () => {
    expect(DOORS.split!.params.safeParse({ child: "slice" }).success).toBe(true);
    expect(DOORS.split!.params.safeParse({}).success).toBe(false);
    expect(DOORS.split!.params.safeParse({ child: "slice", x: 1 }).success).toBe(false);
    expect(DOORS.split).toMatchObject({ touchesWorktree: false, product: "receipt", reads: { decision: "whole" } });
    expect(DOORS.split!.implied).toBeUndefined();
    expect(DOORS["merge-into-parent"]).toMatchObject({ implied: ["tree"], touchesWorktree: true, product: "receipt", reads: {} });
    expect(doorKey("issue-1", "split", 1)).toBe("issue-1/split/1");
  });
});

describe("observations", () => {
  test("pr-merged: pending until merged; closed fails", () => {
    const o = OBSERVATIONS["pr-merged"]!;
    expect(o.state("open")).toBe("pending");
    expect(o.state("merged")).toBe("holds");
    expect(o.state("closed")).toBe("failed");
    expect(o.sensor).toBe("pr-merged");
  });

  test("pr-comments-resolved: failed while a comment is open", () => {
    const o = OBSERVATIONS["pr-comments-resolved"]!;
    expect(o.state({ open: ["c1"] })).toBe("failed");
    expect(o.state({ open: [] })).toBe("holds");
    expect(o.sensor).toBe("pr-comments");
  });
});

describe("issue trigger", () => {
  const t = TRIGGERS.issue!;
  test("matches labels and the owner as assignee", () => {
    expect(t.matches({ labels: ["flaiwheel"], assignee: "owner" }, issue(["flaiwheel"]), "you").matched).toBe(true);
    expect(t.matches({ labels: ["flaiwheel"], assignee: "owner" }, issue(["flaiwheel"], "someone-else"), "you")).toEqual({
      matched: false,
      reason: "assignee is someone-else, not you",
    });
    expect(t.matches({ labels: ["flaiwheel", "hotfix"] }, issue(["flaiwheel"]), "you").reason).toBe("missing label hotfix");
    expect(t.matches({ unlabelled: true }, issue([]), "you").matched).toBe(true);
    expect(t.matches({ unlabelled: true }, issue(["flaiwheel"]), "you").matched).toBe(false);
  });

  test("subject id, specificity, overlap", () => {
    expect(t.subjectId(issue([]))).toBe("issue-1");
    expect(t.specificity({ labels: ["a", "b"] })).toBe(2);
    expect(t.specificity({ unlabelled: true })).toBe(0);
    expect(t.overlaps({ unlabelled: true }, { labels: ["a"] })).toBe(false);
    expect(t.overlaps({ labels: ["a"] }, { labels: ["b"] })).toBe(true);
    expect(t.overlaps({ labels: ["a"], assignee: "x" }, { labels: ["b"], assignee: "y" })).toBe(false);
    expect(t.params.safeParse({ unlabelled: true, labels: ["a"] }).success).toBe(false);
    expect(t.params.safeParse({ label: ["a"] }).success).toBe(false);
  });
});

describe("issue trigger except (fan-out experiment)", () => {
  const t = TRIGGERS.issue!;
  const epic = { labels: ["flaiwheel", "epic"], assignee: "owner", except: ["hotfix"] };
  const hotfix = { labels: ["flaiwheel", "hotfix"], assignee: "owner" };
  const at = (labels: string[]) => ({ number: 1, title: "t", labels, assignee: "you" });
  test("an excluded label refuses the match; overlap needs no excluded label required by the other", () => {
    expect(t.matches(epic, at(["flaiwheel", "epic"]), "you").matched).toBe(true);
    expect(t.matches(epic, at(["flaiwheel", "epic", "hotfix"]), "you")).toEqual({ matched: false, reason: "has label hotfix" });
    expect(t.overlaps(epic, hotfix)).toBe(false);
    expect(t.overlaps(hotfix, epic)).toBe(false);
    expect(t.overlaps(epic, { labels: ["flaiwheel"], assignee: "owner" })).toBe(true);
    expect(t.specificity(epic)).toBe(2);
    expect(t.describe(epic)).toBe("labels flaiwheel, epic, except hotfix, assignee owner");
  });
});

describe("child-of trigger and base (fan-out experiment)", () => {
  const t = TRIGGERS["child-of"]!;
  const s1 = { id: "s1", title: "One", depends_on: [] };
  const relation = { parent: "issue-1", slice: s1, table: [s1] };

  test("child-of never matches a tracker issue", () => {
    for (const labels of [[], ["flaiwheel"], ["flaiwheel", "epic"]]) {
      expect(t.matches({ parent: "epic" }, issue(labels), "you")).toEqual({ matched: false, reason: "child-of starts only from a split" });
    }
    expect(t.specificity({ parent: "epic" })).toBe(0);
    expect(t.overlaps({ parent: "epic" }, { parent: "epic" })).toBe(false);
    expect(t.params.safeParse({ parent: "epic" }).success).toBe(true);
    expect(t.params.safeParse({ parent: "epic", labels: ["x"] }).success).toBe(false);
    expect(t.subjectId(issue([]), relation)).toBe("issue-1-s1");
  });

  test("child-of base is story/<parent>", () => {
    expect(t.base({ parent: "epic" }, relation, { base: "main" })).toBe("story/issue-1");
    expect(t.parentOf!(relation)).toBe("issue-1");
    expect(t.endsWhen!("abandoned")).toBe("abandoned");
    expect(t.endsWhen!("skipped")).toBe("abandoned");
    expect(t.endsWhen!("merged")).toBeUndefined();
  });

  test("issue base is config.base", () => {
    expect(TRIGGERS.issue!.base({ labels: ["flaiwheel"] }, undefined, { base: "trunk" })).toBe("trunk");
    expect(TRIGGERS.issue!.endsWhen).toBeUndefined();
  });
});

describe("fan-out observations", () => {
  const row = (id: string, depends_on: string[] = [], replaces?: string) => ({ id, title: id, depends_on, ...(replaces ? { replaces } : {}) });

  test("deps-merged state: covered all → holds, partial → pending, never failed", () => {
    const o = OBSERVATIONS["deps-merged"]!;
    expect(o.state({ needs: ["s1", "s2"], covered: ["s1", "s2"] })).toBe("holds");
    expect(o.state({ needs: ["s1", "s2"], covered: ["s1"] })).toBe("pending");
    expect(o.state({ needs: ["s1"], covered: [] })).toBe("pending");
    expect(o.state({ needs: [], covered: [] })).toBe("holds");
    expect(o.describe("issue-1", { needs: ["s1", "s2"], covered: ["s1"] })).toBe("1/2 merged (s1 ✓, s2 …)");
    // covered through replaces, transitively
    const table = [row("s1"), row("s2", ["s1"]), row("s2b", ["s1"], "s2"), row("s2c", ["s1"], "s2b"), row("s3", ["s2"])];
    expect(coveredDeps(["s2"], table, ["s2c"])).toEqual(["s2"]);
    expect(coveredDeps(["s2", "s1"], table, ["s1"])).toEqual(["s1"]);
  });

  test("children-merged excludes replaced slices; any abandoned → failed", () => {
    const o = OBSERVATIONS["children-merged"]!;
    const table = [row("s1"), row("s2", ["s1"]), row("s2b", ["s1"], "s2"), row("s3", ["s2b"])];
    const closed: Record<string, string> = { s1: "landed", s2: "abandoned" };
    const v = childStatus(table, (id) => closed[id]);
    expect(v).toEqual({ merged: ["s1"], open: ["s2b", "s3"], abandoned: [] });
    expect(o.state(v)).toBe("pending");
    expect(o.state({ merged: ["s1"], open: ["s3"], abandoned: ["s2b"] })).toBe("failed");
    expect(o.state({ merged: ["s1", "s2b", "s3"], open: [], abandoned: [] })).toBe("holds");
    expect(o.describe("issue-1", { merged: ["s1"], open: ["s3"], abandoned: ["s2"] })).toBe("merged s1 · open s3 · abandoned s2");
  });

  test("integrated-tree declares product code and waitsOnSubjects is set on deps-merged, children-merged and integrated-tree", () => {
    const o = OBSERVATIONS["integrated-tree"]!;
    expect(o.product).toBe("code");
    expect(o.state({ diff: "d", tree: "t", head: "h" })).toBe("holds");
    expect(o.state({ diff: null, tree: null, head: null })).toBe("pending");
    const waiting = Object.values(OBSERVATIONS).filter((x) => x.waitsOnSubjects).map((x) => x.name);
    expect(waiting.sort()).toEqual(["children-merged", "deps-merged", "integrated-tree"]);
    for (const x of Object.values(OBSERVATIONS)) if (x.name !== "integrated-tree") expect(x.product).toBe("fact");
  });

  test("the loader's view rule on an observed code product: a check reads its tree, a judge its diff; no wait limit on deps", () => {
    const r = load({
      policies: {
        "ob.yaml": "policy: ob\nextends: pr-delivery\nstarts: { issue: { labels: [flaiwheel, ob, wide], assignee: owner } }\ngoals:\n  code: { observe: integrated-tree }\n",
        "kid.yaml": "policy: kid\nextends: pr-delivery\nstarts: { child-of: { parent: ob } }\ngoals:\n  deps: { observe: deps-merged }\n  code: { by: builder, needs: [deps] }\n",
      },
    });
    expect(r.refusals).toEqual([]);
    const ob = explainPolicy(r, "ob");
    if (!ob.ok) throw new Error(ob.error);
    expect(ob.text).toMatch(/tests +run tests +on code \(tree\)/);
    expect(ob.text).toMatch(/review +by judge +on code \(diff\)/);
    expect(ob.text).toMatch(/code +observe integrated-tree +code /);
    const kid = explainPolicy(r, "kid");
    if (!kid.ok) throw new Error(kid.error);
    expect(kid.text).toMatch(/deps +observe deps-merged +fact +kid *\n/);
    expect(kid.text).toMatch(/merged +observe pr-merged .*wait 3d/);
  });
});

describe("predicates", () => {
  test("paths and only-paths with globs", () => {
    const f = { paths: ["migrations/001.sql", "src/x.ts"] };
    expect(PREDICATES.paths!.eval(["migrations/**"], f)).toBe(true);
    expect(PREDICATES.paths!.eval(["docs/**"], f)).toBe(false);
    expect(PREDICATES["only-paths"]!.eval(["migrations/**"], f)).toBe(false);
    expect(PREDICATES["only-paths"]!.eval(["migrations/**", "src/*.ts"], f)).toBe(true);
    expect(PREDICATES["only-paths"]!.eval(["**"], { paths: [] })).toBe(false);
    expect(PREDICATES.paths!.eval(["x"], {})).toBeUndefined();
  });

  test("labels, size, policy, extends", () => {
    expect(PREDICATES.labels!.eval(["a", "b"], { labels: ["a", "b", "c"] })).toBe(true);
    expect(PREDICATES.labels!.eval(["a", "d"], { labels: ["a"] })).toBe(false);
    expect(PREDICATES.size!.eval([], { size: 12 })).toBe(12);
    expect(PREDICATES.policy!.eval(["story"], { policy: "story" })).toBe(true);
    expect(PREDICATES.extends!.eval(["pr-delivery"], { extends: ["pr-delivery"] })).toBe(true);
    expect(PREDICATES.extends!.eval(["pr-delivery"], { extends: [] })).toBe(false);
    expect(PREDICATES.policy!.static && PREDICATES.extends!.static).toBe(true);
    expect(PREDICATES.paths!.static).toBe(false);
  });

  test("globs", () => {
    expect(globMatch("migrations/**", "migrations/a/b.sql")).toBe(true);
    expect(globMatch("src/*.ts", "src/a/b.ts")).toBe(false);
    expect(globMatch("**/*.sql", "a.sql")).toBe(true);
    expect(globMatch("**/*.sql", "x/y/a.sql")).toBe(true);
    expect(globMatch("a?.md", "ab.md")).toBe(true);
    expect(globMatch("a.md", "aXmd")).toBe(false);
  });
});
