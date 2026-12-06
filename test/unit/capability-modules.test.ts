/**
 * Capability behaviour is declared in its module (SPEC §5): the evidence rule (SPEC §7.4's table), the journal's
 * evidence text, status's held and failed text, why's "your part", the brief's commands, reading order and How to end,
 * the Stop hook's reason, the default skill of a sub-ref, and the declared properties the inputs are chosen by.
 * Tables reproduce what the kernel and the runtime said before the behaviour moved; a source scan checks the callers
 * no longer name capabilities.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { CAPABILITY_MODULES, defaultSkillOf, type BranchView, type EvidenceView, type FinishView, type RunEnded } from "../../src/vocab/index.ts";

const { writer, builder, judge, decider } = CAPABILITY_MODULES;

function ended(over: { versions?: Record<string, string>; branch?: BranchView; open?: string[]; outcome?: string } = {}): RunEnded {
  return {
    versions: over.versions ?? { spec: "H1" },
    branch: () => over.branch,
    openBlocking: () => over.open ?? [],
    outcome: () => over.outcome,
  };
}

const ev = (ok: boolean, product: Record<string, string> = {}, detail: EvidenceView["detail"] = {}): EvidenceView => ({ ok, product, detail });

describe("evidence rule (SPEC §7.4)", () => {
  test("writer: ok, text filled by the runtime", () => {
    expect(writer.evidence(ended())).toEqual({ ok: true, product: {}, detail: {}, fill: "text" });
  });

  const builderTable: [string, BranchView | undefined, unknown][] = [
    ["never observed", undefined, { ok: false, product: {}, detail: { summary: "nothing committed" } }],
    ["no diff", { diff: null, tree: "T0" }, { ok: false, product: {}, detail: { summary: "nothing committed" } }],
    ["committed", { diff: "D1", tree: "T1" }, { ok: true, product: { diff: "D1", tree: "T1" }, detail: {} }],
  ];
  for (const [name, branch, want] of builderTable) {
    test(`builder: ${name}`, () => expect(builder.evidence(ended({ branch }))).toEqual(want as never));
  }

  const judgeTable: [string, Record<string, string>, string[], unknown][] = [
    ["none open, at a diff", { code: "D1" }, [], { ok: true, product: {}, detail: { open: [], diff: "D1" } }],
    ["open, at a diff", { code: "D2" }, ["F1", "F2"], { ok: false, product: {}, detail: { open: ["F1", "F2"], diff: "D2" } }],
    ["no code version", { spec: "H1" }, [], { ok: true, product: {}, detail: { open: [] } }],
  ];
  for (const [name, versions, open, want] of judgeTable) {
    test(`judge: ${name}`, () => {
      const got = judge.evidence(ended({ versions, open }));
      expect(got).toEqual(want as never);
      expect(Object.keys(got.detail)).toEqual(Object.keys((want as { detail: object }).detail));
    });
  }

  test("decider: an outcome", () => {
    expect(decider.evidence(ended({ outcome: "accept" }))).toEqual({ ok: true, product: { outcome: "accept" }, detail: {} });
  });
  test("decider: no outcome", () => {
    expect(decider.evidence(ended())).toEqual({ ok: false, product: {}, detail: { summary: "no outcome recorded" } });
  });

  test("key order of each result is ok, product, detail(, fill)", () => {
    expect(Object.keys(writer.evidence(ended()))).toEqual(["ok", "product", "detail", "fill"]);
    expect(Object.keys(builder.evidence(ended({ branch: { diff: "D1", tree: "T1" } })))).toEqual(["ok", "product", "detail"]);
    expect(Object.keys(judge.evidence(ended()))).toEqual(["ok", "product", "detail"]);
    expect(Object.keys(decider.evidence(ended()))).toEqual(["ok", "product", "detail"]);
  });
});

describe("journal evidence text", () => {
  const table: [string, string, EvidenceView, string][] = [
    ["writer", "ok", ev(true, { text: "H1" }), "text H1"],
    ["writer", "ok, no text", ev(true), "text ?"],
    ["writer", "failed", ev(false, {}, { summary: "spec.md missing" }), "spec.md missing"],
    ["writer", "failed, no summary", ev(false), "failed"],
    ["builder", "ok", ev(true, { diff: "D1", tree: "T1" }), "D1 T1"],
    ["builder", "ok, no ids", ev(true), "? ?"],
    ["builder", "failed", ev(false, {}, { summary: "nothing committed" }), "nothing committed"],
    ["judge", "0 open at a diff", ev(true, {}, { open: [], diff: "D1" }), "diff D1, 0 open findings"],
    ["judge", "1 open", ev(false, {}, { open: ["F1"], diff: "D1" }), "diff D1, 1 open blocking finding: F1"],
    ["judge", "2 open, no diff", ev(false, {}, { open: ["F1", "F2"] }), "2 open blocking findings: F1, F2"],
    ["judge", "no open list", ev(true), "0 open findings"],
    ["decider", "ok", ev(true, { outcome: "accept" }), "accept"],
    ["decider", "ok, no outcome", ev(true), "?"],
    ["decider", "failed", ev(false, {}, { summary: "no outcome recorded" }), "no outcome recorded"],
  ];
  for (const [cap, name, e, want] of table) {
    test(`${cap}: ${name}`, () => expect(CAPABILITY_MODULES[cap as keyof typeof CAPABILITY_MODULES].evidenceText(e)).toBe(want));
  }
});

describe("status held text", () => {
  const now = (branch?: BranchView) => ({ branch: () => branch });
  const table: [string, string, EvidenceView | undefined, BranchView | undefined, string][] = [
    ["writer", "text", ev(true, { text: "H1" }), undefined, "text H1"],
    ["writer", "no evidence", undefined, undefined, "text ?"],
    ["builder", "branch at the evidence", ev(true, { diff: "D1", tree: "T1" }), { diff: "D1", tree: "T1" }, "D1 T1"],
    ["builder", "branch moved", ev(true, { diff: "D1", tree: "T1" }), { diff: "D2", tree: "T2" }, "D2 T2 (branch updated)"],
    ["builder", "no branch", ev(true, { diff: "D1", tree: "T1" }), undefined, "? ?"],
    ["builder", "no evidence", undefined, { diff: "D1", tree: "T1" }, "D1 T1"],
    ["judge", "0 open", ev(true, {}, { open: [], diff: "D1" }), undefined, "D1 · 0 open findings"],
    ["judge", "open", ev(true, {}, { open: ["F1", "F2"], diff: "D1" }), undefined, "D1 · F1, F2 open"],
    ["judge", "no evidence", undefined, undefined, "? · 0 open findings"],
    ["decider", "outcome", ev(true, { outcome: "wont-fix" }), undefined, "wont-fix"],
    ["decider", "no evidence", undefined, undefined, "?"],
  ];
  for (const [cap, name, e, branch, want] of table) {
    test(`${cap}: ${name}`, () => expect(CAPABILITY_MODULES[cap as keyof typeof CAPABILITY_MODULES].heldText(e, now(branch))).toBe(want));
  }
});

describe("status failed text", () => {
  test("judge: the diff it read and what is open", () => {
    expect(judge.failedText!(ev(false, {}, { open: ["F1"], diff: "D2" }), "1 open")).toEqual({ at: ["D2"], what: "F1 open (blocking)" });
  });
  test("judge: none open keeps the failure's text", () => {
    expect(judge.failedText!(ev(false, {}, { open: [] }), "failed")).toEqual({ at: [], what: "failed" });
  });
  test("judge: no evidence", () => {
    expect(judge.failedText!(undefined, "x")).toEqual({ at: [], what: "x" });
  });
  test("writer, builder, decider declare none: the failure's text as is", () => {
    expect(writer.failedText).toBeUndefined();
    expect(builder.failedText).toBeUndefined();
    expect(decider.failedText).toBeUndefined();
  });
});

describe("why: your part", () => {
  test("builder, with and without checks", () => {
    expect(builder.yourPart(["tests", "lint"], ["spec.md"])).toBe("commit, then `flaiwheel check tests`, then `flaiwheel check lint`, then `flaiwheel end ok`");
    expect(builder.yourPart([], ["spec.md"])).toBe("commit, then `flaiwheel end ok`");
  });
  test("writer: its text files", () => {
    expect(writer.yourPart(["tests"], ["spec.md"])).toBe("write spec.md, then `flaiwheel end ok`");
    expect(writer.yourPart(["tests"], ["pr.md"])).toBe("write pr.md, then `flaiwheel end ok`");
  });
  test("judge", () => expect(judge.yourPart(["tests"], ["spec.md"])).toBe("raise or resolve findings, then `flaiwheel end ok`"));
  test("decider", () => expect(decider.yourPart([], ["spec.md"])).toBe("`flaiwheel outcome <outcome> --note <why>`, then `flaiwheel end ok`"));
});

const finishView = (over: Partial<FinishView> = {}): FinishView => ({
  spec: "/h/subjects/s/spec.md",
  textFiles: ["spec.md"],
  textPaths: ["/h/subjects/s/spec.md"],
  checks: ["tests", "lint"],
  branch: "story/s",
  otherSections: ["notes", "resume"],
  ...over,
});

describe("brief: commands", () => {
  test("check <name> for all but the decider, which reads no repo", () => {
    expect([writer, builder, judge, decider].map((m) => m.checkCommand)).toEqual([true, true, true, false]);
  });
  test("own commands", () => {
    expect(writer.ownCommands).toEqual([]);
    expect(builder.ownCommands).toEqual([]);
    expect(judge.ownCommands).toEqual(["finding '<title>' [--blocking]", "resolve <fid>"]);
    expect(decider.ownCommands).toEqual(["outcome accept|needs-info|duplicate|wont-fix --note '<text>'"]);
  });
});

describe("findings and the product read", () => {
  test("only the judge raises findings", () => {
    expect([writer, builder, judge, decider].map((m) => m.raisesFindings)).toEqual([false, false, true, false]);
  });
  test("only the builder makes code; the writer (on code: the PR body) and the judge read it (inputs.ts finds the rework by these)", () => {
    expect(Object.values(CAPABILITY_MODULES).filter((m) => m.product === "code").map((m) => m.name)).toEqual(["builder"]);
    expect(Object.values(CAPABILITY_MODULES).filter((m) => m.reads.code !== undefined).map((m) => m.name)).toEqual(["writer", "judge"]);
  });
  test("only the writer makes text (brief.ts names its text files as what it may change)", () => {
    expect(Object.values(CAPABILITY_MODULES).filter((m) => m.product === "text").map((m) => m.name)).toEqual(["writer"]);
  });
});

describe("brief: reading order", () => {
  const spec = "/h/subjects/s/spec.md";
  test("writer", () => {
    const want = [
      { file: "issue.md", line: "issue.md: the issue to spec." },
      { file: "repo.md", line: "repo.md: the checks, and the orientation docs to read first in the snapshot." },
    ];
    expect(writer.readingOrder({ spec, hasSpec: false, textFiles: ["spec.md"], readsCode: false })).toEqual(want);
    expect(writer.readingOrder({ spec, hasSpec: true, textFiles: ["spec.md"], readsCode: false })).toEqual(want);
  });
  test("writer on code (the PR body), with and without a spec", () => {
    expect(writer.readingOrder({ spec, hasSpec: true, textFiles: ["pr.md"], readsCode: true })).toEqual([
      { file: "diff.patch", line: `diff.patch: the diff to describe. The spec: ${spec}.` },
      { file: "status.md", line: "status.md: the checks and the review that hold at this diff." },
    ]);
    expect(writer.readingOrder({ spec, hasSpec: false, textFiles: ["pr.md"], readsCode: true })[0]).toEqual({
      file: "diff.patch",
      line: "diff.patch: the diff to describe. There is no spec: describe it against issue.md.",
      covers: ["issue.md"],
    });
  });
  test("builder, with and without a spec", () => {
    expect(builder.readingOrder({ spec, hasSpec: true, textFiles: ["spec.md"], readsCode: false })).toEqual([{ file: spec, line: `${spec}: the spec; what must be true when you are done.` }]);
    expect(builder.readingOrder({ spec, hasSpec: false, textFiles: ["spec.md"], readsCode: false })).toEqual([{ file: "issue.md", line: "issue.md: the issue; there is no spec." }]);
  });
  test("judge, with and without a spec (without, the line stands for issue.md)", () => {
    expect(judge.readingOrder({ spec, hasSpec: true, textFiles: ["spec.md"], readsCode: false })).toEqual([{ file: "diff.patch", line: `diff.patch: the diff against the base. The spec: ${spec}.` }]);
    expect(judge.readingOrder({ spec, hasSpec: false, textFiles: ["spec.md"], readsCode: false })).toEqual([
      { file: "diff.patch", line: "diff.patch: the diff against the base. There is no spec: judge it against issue.md.", covers: ["issue.md"] },
    ]);
  });
  test("decider", () => {
    expect(decider.readingOrder({ spec, hasSpec: true, textFiles: ["spec.md"], readsCode: false })).toEqual([{ file: "issue.md", line: "issue.md: the issue to decide on." }]);
  });
});

describe("brief: how to end", () => {
  test("writer, spec.md alone", () => {
    expect(writer.finishLines(finishView())).toEqual([
      "Write /h/subjects/s/spec.md, then `flaiwheel handoff notes '<the decisions you took>'`, then `flaiwheel end ok`. Its sha256 is your evidence.",
    ]);
  });
  test("writer, pr.md alone", () => {
    expect(writer.finishLines(finishView({ textFiles: ["pr.md"], textPaths: ["/h/subjects/s/pr.md"] }))[0]).toStartWith("Write /h/subjects/s/pr.md, then ");
  });
  test("writer, an end check's files", () => {
    const v = finishView({ textFiles: ["spec.md", "slices.json"], textPaths: ["/h/subjects/s/spec.md", "/h/subjects/s/slices.json"] });
    expect(writer.finishLines(v)).toEqual([
      "Write /h/subjects/s/spec.md and /h/subjects/s/slices.json, then `flaiwheel handoff notes '<the decisions you took>'`, then `flaiwheel end ok`. One sha256 over spec.md and slices.json is your evidence; `end ok` is refused, with every problem listed, until slices.json passes its check.",
    ]);
  });
  test("builder, with and without checks", () => {
    expect(builder.finishLines(finishView())).toEqual([
      "Commit on story/s (`git add -A && git commit -m '<what and why>'`), then `flaiwheel check tests`, `flaiwheel check lint`. Uncommitted files are not checked and not reviewed.",
      "Once the commit and the checks succeeded: `flaiwheel handoff proof '<what shows it works>'` (or notes, resume), then `flaiwheel end ok`.",
    ]);
    expect(builder.finishLines(finishView({ checks: [] }))[0]).toContain(", then the checks. ");
  });
  test("judge", () => {
    expect(judge.finishLines(finishView())).toEqual([
      "When your skills' work is done: `flaiwheel handoff proof '<what you checked>'` (or notes, resume), then `flaiwheel end ok`. You pass if no blocking finding is open.",
    ]);
  });
  test("decider", () => {
    expect(decider.finishLines(finishView())).toEqual(["`flaiwheel outcome <accept|needs-info|duplicate|wont-fix> --note '<why, for the author>'`, then `flaiwheel end ok`."]);
  });
});

describe("Stop hook: how it ends", () => {
  test("builder, with and without checks", () => {
    expect(builder.stopHow(["tests", "lint"], ["spec.md"])).toBe("commit, flaiwheel check tests, flaiwheel check lint");
    expect(builder.stopHow([], ["spec.md"])).toBe("commit");
  });
  test("writer, judge, decider", () => {
    expect(writer.stopHow(["tests"], ["spec.md"])).toBe("write spec.md");
    expect(writer.stopHow(["tests"], ["pr.md"])).toBe("write pr.md");
    expect(judge.stopHow(["tests"], ["spec.md"])).toBe("raise or resolve findings");
    expect(decider.stopHow([], ["spec.md"])).toBe("flaiwheel outcome <outcome> --note <why>");
  });
});

describe("default skills", () => {
  test("each module's default and its sub-ref prefix", () => {
    expect([writer, builder, judge, decider].map((m) => [m.defaultSkill, m.refSkillPrefix])).toEqual([
      ["flaiwheel-spec", "flaiwheel-"],
      ["flaiwheel-build", "flaiwheel-"],
      ["flaiwheel-review", "review-"],
      ["flaiwheel-decide", "flaiwheel-"],
    ]);
  });
  const table: [string, string | undefined][] = [
    ["writer", "flaiwheel-spec"],
    ["builder", "flaiwheel-build"],
    ["judge", "flaiwheel-review"],
    ["decider", "flaiwheel-decide"],
    ["writer/slice", "flaiwheel-slice"],
    ["builder/fast", "flaiwheel-fast"],
    ["judge/security", "review-security"],
    ["decider/triage", "flaiwheel-triage"],
    // the loader writes defaults in before it refuses an unknown capability
    ["unknown", undefined],
    ["unknown/x", "flaiwheel-x"],
  ];
  for (const [ref, want] of table) test(ref, () => expect(defaultSkillOf(ref)).toBe(want as string));
});

describe("callers ask the module, never name a capability", () => {
  const SRC = resolve(import.meta.dir, "..", "..", "src");
  // no justified exception remains: each of these compares no capability name
  const files = [
    "kernel/step.ts",
    "runtime/summary.ts",
    "runtime/status.ts",
    "runtime/why.ts",
    "runtime/brief.ts",
    "runtime/inputs.ts",
    "adapters/run-hooks.ts",
    "vocab/capabilities/params.ts",
    "vocab/capabilities/index.ts",
  ];
  for (const f of files) {
    test(f, () => {
      const code = readFileSync(resolve(SRC, f), "utf8");
      for (const cap of Object.keys(CAPABILITY_MODULES)) {
        // as a string literal: a capability name a switch or a comparison could test
        expect(code).not.toMatch(new RegExp(`["'\`]${cap}["'\`]`));
      }
    });
  }
});
