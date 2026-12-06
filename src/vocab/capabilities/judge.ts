import type { Json } from "../../schema/common.ts";
import type { CapabilityModule } from "../types.ts";
import { openOf } from "./evidence.ts";
import { CAPABILITY_PARAMS, DEFAULT_SKILLS } from "./params.ts";
import { FLAIWHEEL_BASH } from "./policy.ts";

export const judge: CapabilityModule = {
  name: "judge",
  mayChange: "nothing",
  runner: "snapshot",
  readOnly: true,
  product: "decision",
  productIds: ["evidence"],
  reads: { code: "diff" },
  endsWith: "findings raised or resolved",
  params: CAPABILITY_PARAMS,
  defaultSkill: DEFAULT_SKILLS.judge,
  toolPolicy: {
    restricted: true,
    mode: "default",
    tools: ["Read", "Glob", "Grep", "Bash", "Skill"],
    allow: ["Read", "Glob", "Grep", FLAIWHEEL_BASH],
    deny: ["Edit", "Write", "NotebookEdit"],
    reads: ["run", "subject"], // its run folder holds its inputs and its plugin; it has no tool that writes
    checks: true,
  },
  // SPEC §7.4: ok when no blocking finding is open as the run ended; the detail lists them, at the diff it read
  evidence(run) {
    const open = run.openBlocking();
    const detail: Record<string, Json> = { open };
    if (run.versions.code !== undefined) detail.diff = run.versions.code;
    return { ok: open.length === 0, product: {}, detail };
  },
  evidenceText(ev) {
    const open = openOf(ev);
    const diff = typeof ev.detail.diff === "string" ? `diff ${ev.detail.diff}, ` : "";
    return open.length === 0 ? `${diff}0 open findings` : `${diff}${open.length} open blocking finding${open.length === 1 ? "" : "s"}: ${open.join(", ")}`;
  },
  heldText(ev) {
    const open = openOf(ev);
    const diff = typeof ev?.detail.diff === "string" ? ev.detail.diff : "?";
    return `${diff} · ${open.length === 0 ? "0 open findings" : `${open.join(", ")} open`}`;
  },
  failedText(ev, text) {
    const open = openOf(ev);
    const at = typeof ev?.detail.diff === "string" ? [ev.detail.diff] : [];
    return { at, what: open.length > 0 ? `${open.join(", ")} open (blocking)` : text };
  },
  yourPart: () => "raise or resolve findings, then `flaiwheel end ok`",
  refSkillPrefix: "review-", // SPEC §3: judge/<area> follows review-<area>
  raisesFindings: true,
  checkCommand: true,
  ownCommands: ["finding '<title>' [--blocking]", "resolve <fid>"],
  readingOrder: (v) => [
    {
      file: "diff.patch",
      line: `diff.patch: the diff against the base.${v.hasSpec ? ` The spec: ${v.spec}.` : " There is no spec: judge it against issue.md."}`,
      ...(v.hasSpec ? {} : { covers: ["issue.md"] }),
    },
  ],
  finishLines: (v) => [
    `When your skills' work is done: \`flaiwheel handoff proof '<what you checked>'\` (or ${v.otherSections.join(", ")}), then \`flaiwheel end ok\`. You pass if no blocking finding is open.`,
  ],
  stopHow: () => "raise or resolve findings",
};
