import { capabilityModule } from "../grants.ts";
import type { CapabilityModule, EvidenceRule } from "../types.ts";
import { failedSummary } from "./evidence.ts";
import { DECIDER_PARAMS, DEFAULT_CHOICES, DEFAULT_SKILLS } from "./params.ts";

/** The fields a decider's values change: its values, its `outcome` command and its How to end line. */
function choicesOf(of: readonly string[]) {
  return {
    choices: of,
    ownCommands: [`outcome ${of.join("|")} --note '<text>'`],
    finishLines: () => [`\`flaiwheel outcome <${of.join("|")}> --note '<why, for the author>'\`, then \`flaiwheel end ok\`.`],
  };
}

export const decider: CapabilityModule = capabilityModule({
  name: "decider",
  grants: { write: "none", subject: false, exec: "inspect", config: "isolated", credentials: false },
  needs: {},
  product: "decision",
  productIds: ["outcome"],
  reads: {},
  endsWith: "an outcome recorded",
  params: DECIDER_PARAMS,
  // experiment: a goal names the values its decision takes (today's four by default)
  shape: (p) => choicesOf(Array.isArray(p.of) ? (p.of as string[]) : DEFAULT_CHOICES),
  defaultSkill: DEFAULT_SKILLS.decider,
  // SPEC §7.4: the outcome it recorded, or failed when it recorded none
  evidence(run): EvidenceRule {
    const o = run.outcome();
    if (o === undefined) return { ok: false, product: {}, detail: { summary: "no outcome recorded" } };
    return { ok: true, product: { outcome: o }, detail: {} };
  },
  evidenceText: (ev) => (ev.ok ? (ev.product.outcome ?? "?") : failedSummary(ev)),
  heldText: (ev) => ev?.product.outcome ?? "?",
  yourPart: () => "`flaiwheel outcome <outcome> --note <why>`, then `flaiwheel end ok`",
  refSkillPrefix: "flaiwheel-",
  raisesFindings: false,
  ...choicesOf(DEFAULT_CHOICES),
  readingOrder: () => [{ file: "issue.md", line: "issue.md: the issue to decide on." }],
  stopHow: () => "flaiwheel outcome <outcome> --note <why>",
});
