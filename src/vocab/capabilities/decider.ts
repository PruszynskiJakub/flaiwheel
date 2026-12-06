import type { CapabilityModule, EvidenceRule } from "../types.ts";
import { failedSummary } from "./evidence.ts";
import { CAPABILITY_PARAMS, DEFAULT_SKILLS } from "./params.ts";
import { FLAIWHEEL_BASH } from "./policy.ts";

export const decider: CapabilityModule = {
  name: "decider",
  mayChange: "nothing",
  runner: "subject-folder",
  readOnly: true,
  product: "decision",
  productIds: ["outcome"],
  reads: {},
  endsWith: "an outcome recorded",
  params: CAPABILITY_PARAMS,
  defaultSkill: DEFAULT_SKILLS.decider,
  toolPolicy: {
    restricted: true,
    mode: "default",
    tools: ["Read", "Glob", "Grep", "Bash", "Skill"],
    allow: ["Read", "Glob", "Grep", FLAIWHEEL_BASH],
    deny: ["Edit", "Write", "NotebookEdit"],
    reads: ["inputs", "plugin"],
    checks: false, // it reads no repo
  },
  // SPEC §7.4: the outcome it recorded, or failed when it recorded none
  evidence(run): EvidenceRule {
    const o = run.outcome();
    if (o === undefined) return { ok: false, product: {}, detail: { summary: "no outcome recorded" } };
    return { ok: true, product: { outcome: o }, detail: {} };
  },
  evidenceText: (ev) => (ev.ok ? (ev.product.outcome ?? "?") : failedSummary(ev)),
  heldText: (ev) => ev?.product.outcome ?? "?",
  yourPart: () => "`flaiwheel outcome <outcome> --note <why>`, then `flaiwheel end ok`",
};
