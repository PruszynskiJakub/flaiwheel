import type { CapabilityModule } from "../types.ts";
import { failedSummary } from "./evidence.ts";
import { CAPABILITY_PARAMS, DEFAULT_SKILLS } from "./params.ts";
import { FLAIWHEEL_BASH } from "./policy.ts";

export const writer: CapabilityModule = {
  name: "writer",
  mayChange: "subjects/<s>/spec.md only",
  runner: "subject-folder",
  readsRepoAt: "base",
  readOnly: false,
  product: "text",
  productIds: ["text"],
  reads: {},
  endsWith: "spec.md written",
  params: CAPABILITY_PARAMS,
  defaultSkill: DEFAULT_SKILLS.writer,
  toolPolicy: {
    restricted: true,
    mode: "default",
    tools: ["Read", "Glob", "Grep", "Edit", "Write", "Bash", "Skill"],
    allow: ["Read", "Glob", "Grep", "Edit", "Write", FLAIWHEEL_BASH],
    deny: [], // its reads are denied to its write tools by path: they reach the subject folder alone
    reads: ["snapshot", "inputs", "plugin"],
    checks: false, // it can write: a file it writes, a check would run (SPEC §10.3)
  },
  // SPEC §7.4: ok; the runtime hashes spec.md into product.text, since the kernel reads no files
  evidence: () => ({ ok: true, product: {}, detail: {}, fill: "text" }),
  evidenceText: (ev) => (ev.ok ? `text ${ev.product.text ?? "?"}` : failedSummary(ev)),
  heldText: (ev) => `text ${ev?.product.text ?? "?"}`,
  yourPart: () => "write spec.md, then `flaiwheel end ok`",
};
