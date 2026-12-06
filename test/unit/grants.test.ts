/**
 * Grants (experiment: docs/wiki/explorations/capabilities-decomposed.md): a capability's workspace, tool policy,
 * check command and write scope follow from one grant set, and the invariants refuse a set that is unsafe or can't
 * make its product. SPEC §10.3's four policies stay pinned as literals in tool-policy.test.ts.
 */
import { describe, expect, test } from "bun:test";
import { CAPABILITY_ONLY } from "../../src/schema/entries.ts";
import { grantsLooser, mergeGrants } from "../../src/vocab/grants.ts";
import { CAPABILITY_MODULES, capabilityModule, grantRefusals, toolPolicyOf, workspaceOf, type Grants } from "../../src/vocab/index.ts";

const CAPS = ["writer", "builder", "judge", "decider"] as const;
const base: Grants = { write: "none", subject: false, exec: "inspect", config: "isolated", credentials: false };

describe("the four capabilities, derived from their grants", () => {
  test("each module's derived fields are its grants' (SPEC §10.1)", () => {
    for (const c of CAPS) {
      const m = CAPABILITY_MODULES[c];
      expect(m.toolPolicy).toEqual(toolPolicyOf(m.grants));
      const ws = workspaceOf(m.grants);
      expect([m.runner, m.readsRepoAt, m.readOnly]).toEqual([ws.runner, ws.readsRepoAt, ws.readOnly]);
    }
  });
  test("runners, read-only and the snapshot at the base, as SPEC §10.1 has them", () => {
    const row = (c: (typeof CAPS)[number]) => [CAPABILITY_MODULES[c].runner, CAPABILITY_MODULES[c].readOnly, CAPABILITY_MODULES[c].readsRepoAt ?? null];
    expect(row("writer")).toEqual(["subject-folder", false, "base"]);
    expect(row("builder")).toEqual(["worktree", false, null]);
    expect(row("judge")).toEqual(["snapshot", true, null]);
    expect(row("decider")).toEqual(["subject-folder", true, null]);
  });
  test("what each may change (SPEC §10.1)", () => {
    expect(CAPS.map((c) => CAPABILITY_MODULES[c].mayChange)).toEqual(["subjects/<s>/spec.md only", "the worktree, branch story/<s>", "nothing", "nothing"]);
  });
  test("only the builder keeps credentials (SPEC §10.3)", () => {
    expect(CAPS.filter((c) => CAPABILITY_MODULES[c].grants.credentials)).toEqual(["builder"]);
  });
  test("the capability-only journal kinds belong to the products that need them", () => {
    expect(CAPABILITY_ONLY).toEqual({ "finding.raised": "judge", "finding.resolved": "judge", "outcome.recorded": "decider" });
  });
});

describe("invariants", () => {
  test("I2: write and the checks never together", () => {
    expect(grantRefusals({ ...base, write: "subject", exec: "checks" })).toEqual(["write and the checks: a check would run what the run wrote (I2)"]);
  });
  test("I3: exec any only in its own worktree", () => {
    expect(grantRefusals({ ...base, repo: "head", exec: "any" })).toEqual(["exec any outside its own worktree: no read-only promise holds in bypass (I3)"]);
  });
  test("I4: credentials only for bypass in its own worktree", () => {
    expect(grantRefusals({ ...base, repo: "head", credentials: true })).toEqual(["credentials without its own worktree in bypass (I4)"]);
  });
  test("I5: a decision about the code never from a run that can change it", () => {
    expect(grantRefusals({ ...base, write: "worktree", exec: "any", repo: "head" }, { repo: "head", vouchesForCode: true })).toContain("a decision about the code from a run that can change it (I5)");
  });
  test("I7: the product's needs hold", () => {
    expect(grantRefusals(base, { write: "subject", repo: "base" })).toEqual(["the product needs write subject, the grants give none (I7)", "the product needs the repo at base (I7)"]);
  });
  test("a module whose grants break an invariant is refused when it is built", () => {
    const judge = CAPABILITY_MODULES.judge;
    const { runner: _r, readsRepoAt: _b, readOnly: _o, toolPolicy: _t, checkCommand: _c, mayChange: _m, ...decl } = judge;
    expect(() => capabilityModule({ ...decl, grants: { ...judge.grants, write: "worktree" } })).toThrow("capability judge: ");
    expect(capabilityModule(decl).toolPolicy).toEqual(judge.toolPolicy);
  });
  test("no grant word for an outward effect", () => {
    expect(Object.keys(base).sort()).toEqual(["config", "credentials", "exec", "subject", "write"]);
  });
});

describe("a goal's grants (`with: { may }`) and an overlay's narrowing", () => {
  const builder = CAPABILITY_MODULES.builder.grants;
  test("narrowing a builder out of bypass drops its credentials unless `may` names them", () => {
    expect(mergeGrants(builder, { exec: "inspect" }).credentials).toBe(false);
    expect(mergeGrants(builder, {}).credentials).toBe(true);
  });
  test("looser, one line per grant; narrower, none", () => {
    const docs = mergeGrants(builder, { exec: "inspect", config: "isolated", paths: ["docs/**"] });
    expect(grantsLooser(builder, docs)).toEqual([]);
    expect(grantsLooser(docs, builder)).toEqual(["exec inspect -> any", "config isolated -> repo", "credentials", "paths docs/** -> everything"]);
    expect(grantsLooser(docs, { ...docs, paths: ["docs/api/**"] })).toEqual(["paths docs/** -> docs/api/**"]);
    expect(grantsLooser({ ...base, write: "subject" }, { ...base, write: "worktree" })).toEqual(["write subject -> worktree"]);
    expect(grantsLooser({ ...base, write: "subject" }, base)).toEqual([]);
  });
});
