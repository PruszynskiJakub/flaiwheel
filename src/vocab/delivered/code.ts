/**
 * `make: $code` (SPEC §5, §10.1): the run commits on `story/<issue>` in the issue's worktree, and those commits are
 * the code. It delivers no file, so `end ok` checks nothing and the brief has no Outputs line for it. Evidence: the
 * branch's diff and tree; failed `nothing committed` if the run made none (SPEC §7.4). Pure.
 */
import type { DeliveredModule, EvidenceRule, EvidenceView } from "../types.ts";

/** The issue's branch as last observed: its diff id (null when empty: nothing committed) and tree. */
export interface BranchVersions {
  diff: string | null;
  tree: string;
}

/** SPEC §7.4: the branch's diff and tree as the code's version, or failed when nothing was committed. */
export function codeEvidence(branch: BranchVersions | undefined): EvidenceRule {
  if (!branch || branch.diff === null) return { ok: false, version: {}, detail: { summary: "nothing committed" } };
  return { ok: true, version: { diff: branch.diff, tree: branch.tree }, detail: {} };
}

/** A failed evidence's summary, else `failed`. */
export function failedSummary(ev: EvidenceView): string {
  return typeof ev.detail.summary === "string" ? ev.detail.summary : "failed";
}

function checkSteps(checks: readonly string[]): string[] {
  return checks.map((c) => `\`flaiwheel check ${c}\``);
}

/**
 * The How to end line of a `make: $code` goal: commit, run the checks on the code, write the files it also delivers
 * (`alsoWrite`, beside the commits), then `end ok`.
 */
export function codeHowToEnd(checks: readonly string[], alsoWrite: readonly string[]): string {
  const after = checks.length > 0 ? `, then ${checkSteps(checks).join(", ")}` : "";
  const write = alsoWrite.length > 0 ? `Write ${alsoWrite.join(", ")} to $FLAIWHEEL_OUT. ` : "";
  return (
    `Commit your work in the worktree (\`git add -A && git commit -m '<what and why>'\`)${after}: uncommitted files are not checked and not reviewed. ` +
    `${write}Then \`flaiwheel end ok --note '<what you did>'\`.`
  );
}

export const code: DeliveredModule = {
  key: "$code",
  makes: "code",
  // SPEC §5: redone when an approval or a file goal it names changes; never on the code it makes itself
  redoWhen: { tokens: [], goals: ["approval", "files"], allowed: "goal names only (approvals, goals that make files)" },
  files: () => [],
  outputLines: () => [],
  howToEnd: (_goal, checks) => codeHowToEnd(checks, []),
  check: () => [],
  evidenceText: (ev) => (ev.ok ? `${ev.version.diff ?? "?"} ${ev.version.tree ?? "?"}` : failedSummary(ev)),
  yourPart: (_goal, checks) => ["commit", ...checkSteps(checks), "`flaiwheel end ok`"].join(", then "),
};
