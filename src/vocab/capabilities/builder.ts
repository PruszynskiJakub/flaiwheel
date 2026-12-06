import type { CapabilityModule, EvidenceRule } from "../types.ts";
import { failedSummary } from "./evidence.ts";
import { CAPABILITY_PARAMS, DEFAULT_SKILLS } from "./params.ts";

export const builder: CapabilityModule = {
  name: "builder",
  mayChange: "the worktree, branch story/<s>",
  runner: "worktree",
  readOnly: false,
  product: "code",
  productIds: ["diff", "tree"],
  reads: { decision: "whole", text: "whole" },
  endsWith: "work committed",
  params: CAPABILITY_PARAMS,
  defaultSkill: DEFAULT_SKILLS.builder,
  toolPolicy: {
    restricted: false, // the repo's own CLAUDE.md, skills and settings load
    mode: "bypass", // nobody answers a prompt; it works in its own worktree
    allow: [],
    deny: [],
    reads: ["subject", "plugin"],
    checks: false, // it runs anything
  },
  // SPEC §7.4: the branch's diff and tree, or failed when nothing was committed
  evidence(run): EvidenceRule {
    const b = run.branch();
    if (!b || b.diff === null) return { ok: false, product: {}, detail: { summary: "nothing committed" } };
    return { ok: true, product: { diff: b.diff, tree: b.tree }, detail: {} };
  },
  evidenceText: (ev) => (ev.ok ? `${ev.product.diff ?? "?"} ${ev.product.tree ?? "?"}` : failedSummary(ev)),
  heldText(ev, now) {
    const b = now.branch();
    const moved = b && ev?.product.tree && b.tree !== ev.product.tree ? " (branch updated)" : "";
    return `${b?.diff ?? "?"} ${b?.tree ?? "?"}${moved}`;
  },
  yourPart: (checks) => ["commit", ...checks.map((c) => `\`flaiwheel check ${c}\``), "`flaiwheel end ok`"].join(", then "),
};
