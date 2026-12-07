import type { CapabilityModule } from "../types.ts";
import { failedSummary } from "./evidence.ts";
import { CAPABILITY_PARAMS, DEFAULT_SKILLS } from "./params.ts";
import { FLAIWHEEL_BASH } from "./policy.ts";

export const writer: CapabilityModule = {
  name: "writer",
  mayChange: "subjects/<s>/spec.md only", // or its ref's text files (writer/slice, writer/pr): END_CHECKS
  runner: "subject-folder",
  readsRepoAt: "base",
  readOnly: false,
  product: "text",
  productIds: ["text"],
  // on: code (writer/pr): it reads the diff, and its snapshot is at the code's head, not the base (NOTES, Rulings 2026-12-06)
  reads: { code: "diff" },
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
  yourPart: (_checks, files) => `write ${files.join(" and ")}, then \`flaiwheel end ok\``,
  refSkillPrefix: "flaiwheel-",
  raisesFindings: false,
  checkCommand: true,
  ownCommands: [],
  readingOrder: (v) =>
    v.readsCode
      ? [
          {
            file: "diff.patch",
            line: `diff.patch: the diff to describe.${v.hasSpec ? ` The spec: ${v.spec}.` : " There is no spec: describe it against issue.md."}`,
            ...(v.hasSpec ? {} : { covers: ["issue.md"] }),
          },
          { file: "status.md", line: "status.md: the checks and the review that hold at this diff." },
        ]
      : [
          { file: "issue.md", line: "issue.md: the issue to spec." },
          { file: "repo.md", line: "repo.md: the checks, and the orientation docs to read first in the snapshot." },
        ],
  finishLines(v) {
    const handoff = "then `flaiwheel handoff notes '<the decisions you took>'`, then `flaiwheel end ok`.";
    if (v.textFiles.length === 1) return [`Write ${v.textPaths[0]}, ${handoff} Its sha256 is your evidence.`];
    return [
      `Write ${v.textPaths.join(" and ")}, ${handoff} One sha256 over ${v.textFiles.join(" and ")} is your evidence; \`end ok\` is refused, with every problem listed, until ${v.textFiles.at(-1)} passes its check.`,
    ];
  },
  stopHow: (_checks, files) => `write ${files.join(" and ")}`,
};
