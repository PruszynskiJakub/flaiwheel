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
  refSkillPrefix: "flaiwheel-",
  raisesFindings: false,
  checkCommand: true,
  ownCommands: [],
  readingOrder: (v) =>
    v.hasSpec ? [{ file: v.spec, line: `${v.spec}: the spec; what must be true when you are done.` }] : [{ file: "issue.md", line: "issue.md: the issue; there is no spec." }],
  finishLines(v) {
    const checks = v.checks.length > 0 ? v.checks.map((c) => `\`flaiwheel check ${c}\``).join(", ") : "the checks";
    return [
      `Commit on ${v.branch} (\`git add -A && git commit -m '<what and why>'\`), then ${checks}. Uncommitted files are not checked and not reviewed.`,
      `Once the commit and the checks succeeded: \`flaiwheel handoff proof '<what shows it works>'\` (or ${v.otherSections.join(", ")}), then \`flaiwheel end ok\`.`,
    ];
  },
  stopHow: (checks) => ["commit", ...checks.map((c) => `flaiwheel check ${c}`)].join(", "),
};
