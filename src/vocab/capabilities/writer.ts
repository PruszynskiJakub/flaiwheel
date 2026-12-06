import { capabilityModule } from "../grants.ts";
import type { CapabilityModule } from "../types.ts";
import { failedSummary } from "./evidence.ts";
import { DEFAULT_SKILLS, WRITER_PARAMS } from "./params.ts";

export const writer: CapabilityModule = capabilityModule({
  name: "writer",
  grants: { write: "subject", repo: "base", subject: false, exec: "inspect", config: "isolated", credentials: false },
  needs: { write: "subject" },
  product: "text",
  productIds: ["text"],
  reads: {},
  endsWith: "spec.md written",
  params: WRITER_PARAMS,
  textFiles: ["spec.md"],
  // experiment: a goal names its text product's files and end check (today's writer/slice: spec.md, slices.json, slices)
  shape: (p) => ({
    textFiles: Array.isArray(p.files) ? (p.files as string[]) : ["spec.md"],
    ...(typeof p.check === "string" ? { endCheck: p.check } : {}),
  }),
  defaultSkill: DEFAULT_SKILLS.writer,
  // SPEC §7.4: ok; the runtime hashes spec.md into product.text, since the kernel reads no files
  evidence: () => ({ ok: true, product: {}, detail: {}, fill: "text" }),
  evidenceText: (ev) => (ev.ok ? `text ${ev.product.text ?? "?"}` : failedSummary(ev)),
  heldText: (ev) => `text ${ev?.product.text ?? "?"}`,
  yourPart: () => "write spec.md, then `flaiwheel end ok`",
  refSkillPrefix: "flaiwheel-",
  raisesFindings: false,
  ownCommands: [],
  readingOrder: () => [
    { file: "issue.md", line: "issue.md: the issue to spec." },
    { file: "repo.md", line: "repo.md: the checks, and the orientation docs to read first in the snapshot." },
  ],
  finishLines(v) {
    const handoff = "then `flaiwheel handoff notes '<the decisions you took>'`, then `flaiwheel end ok`.";
    if (v.textFiles.length === 1) return [`Write ${v.spec}, ${handoff} Its sha256 is your evidence.`];
    return [
      `Write ${v.textPaths.join(" and ")}, ${handoff} One sha256 over ${v.textFiles.join(" and ")} is your evidence; \`end ok\` is refused, with every problem listed, until ${v.textFiles.at(-1)} passes its check.`,
    ];
  },
  stopHow: () => "write spec.md",
});
