/**
 * Capability behaviour is declared in its module (SPEC §5): the evidence rule (SPEC §7.4's table), the journal's
 * evidence text, status's held and failed text, and why's "your part". Tables reproduce what the kernel and the
 * runtime said before the behaviour moved; a source scan checks the callers no longer name capabilities.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { CAPABILITY_MODULES, type BranchView, type EvidenceView, type RunEnded } from "../../src/vocab/index.ts";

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
    expect(builder.yourPart(["tests", "lint"])).toBe("commit, then `flaiwheel check tests`, then `flaiwheel check lint`, then `flaiwheel end ok`");
    expect(builder.yourPart([])).toBe("commit, then `flaiwheel end ok`");
  });
  test("writer", () => expect(writer.yourPart(["tests"])).toBe("write spec.md, then `flaiwheel end ok`"));
  test("judge", () => expect(judge.yourPart(["tests"])).toBe("raise or resolve findings, then `flaiwheel end ok`"));
  test("decider", () => expect(decider.yourPart([])).toBe("`flaiwheel outcome <outcome> --note <why>`, then `flaiwheel end ok`"));
});

describe("callers ask the module, never name a capability", () => {
  const SRC = resolve(import.meta.dir, "..", "..", "src");
  const files = ["kernel/step.ts", "runtime/summary.ts", "runtime/status.ts", "runtime/why.ts"];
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
