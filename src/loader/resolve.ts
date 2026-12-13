/**
 * One policy file to the loader's working form (SPEC §4.2). Pure. A policy is one complete, flat file: no parent.
 * Refuses what is wrong with one goal entry on its own: `make:` and `by:`, the AI-only keys, `with:` off an action.
 */
import type { MakeItem, PolicyFile, PolicyGoal } from "../schema/index.ts";
import { FILE_NAME_RE, KIND_OF_VERB, MAKE_CODE, MAKE_FINDINGS, VERBS } from "../schema/index.ts";
import type { Refusal } from "./types.ts";
import type { Work, WorkGoal } from "./work.ts";

/** The keys only an AI goal (`make:`) takes (SPEC §4.1). */
const AI_ONLY = ["by", "skills", "do"] as const;

function listOf(v: string | readonly string[]): string[] {
  return typeof v === "string" ? [v] : [...v];
}

/** What an AI goal hands back, refusing what `make:` can't name (SPEC §4.1). */
function makeOf(raw: string | readonly string[], refuse: (code: Refusal["code"], what: string) => void): MakeItem[] {
  const items = listOf(raw);
  if (items.length === 0) {
    refuse("make", "make: is an empty list; it names $code, $findings or file names");
    return [];
  }
  const bad = items.filter((x) => x !== MAKE_CODE && x !== MAKE_FINDINGS && !FILE_NAME_RE.test(x));
  if (bad.length > 0) {
    refuse("make", `make: names ${bad.map((x) => JSON.stringify(x)).join(", ")}; it names $code, $findings or plain file names`);
    return [];
  }
  const twice = items.filter((x, i) => items.indexOf(x) !== i);
  if (twice.length > 0) refuse("make", `make: names ${[...new Set(twice)].join(", ")} twice`);
  if (items.includes(MAKE_CODE) && items.includes(MAKE_FINDINGS)) {
    refuse("make", "make: names both $code and $findings; a goal makes one of them");
  }
  return items as MakeItem[];
}

export function goalFromFile(name: string, g: PolicyGoal, label: string, policy: string, refusals: Refusal[]): WorkGoal {
  const verb = VERBS.find((k) => g[k] !== undefined)!;
  const kind = KIND_OF_VERB[verb];
  const refuse = (code: Refusal["code"], what: string) => refusals.push({ code, policy, goal: name, file: label, message: `${policy}: goal ${name} (${label}): ${what}` });
  let target = kind === "ai" ? (g.by ?? "") : String(g[verb]);
  if (kind === "action" || kind === "wait") {
    // flaiwheel's actions and waits are its words: written with a $ (`act: $open-pr`), held without it
    if (target.startsWith("$")) target = target.slice(1);
    else refuse("missing-dollar", `${verb}: ${target} is flaiwheel's word and takes a $: write ${verb}: $${target}`);
  }
  const out: WorkGoal = { name, kind, target, requires: [...(g.requires ?? [])] };
  if (kind === "ai") {
    out.make = makeOf(g.make!, refuse);
    if (g.by === undefined) refuse("by", "make: needs by: <executor> (who makes it)");
    if (g.skills !== undefined) out.skills = [...g.skills];
    if (g.do !== undefined) out.do = g.do;
  } else {
    const extra = AI_ONLY.filter((k) => g[k] !== undefined);
    if (extra.length > 0) refuse("ai-only-key", `${extra.join(", ")} ${extra.length === 1 ? "is" : "are"} only for an AI goal (make:), not ${verb}:`);
  }
  if (g.with !== undefined) {
    if (kind === "action") out.with = g.with;
    else refuse("with-not-action", `with: is only for an action (act:), not ${verb}: (${Object.keys(g.with).join(", ") || "empty"})`);
  }
  if (g["redo-when"] !== undefined) out.redoWhen = listOf(g["redo-when"]);
  if (g["if-fails"] !== undefined) out.ifFails = g["if-fails"];
  if (g.description !== undefined) out.description = g.description;
  return out;
}

/** The working form of one policy file. */
export function workOf(f: PolicyFile, label: string, refusals: Refusal[]): Work {
  const goals = new Map<string, WorkGoal>();
  for (const [gname, g] of Object.entries(f.goals)) goals.set(gname, goalFromFile(gname, g, label, f.policy, refusals));
  return { name: f.policy, file: label, goals, done: [...f.done], limits: { ...(f.limits ?? {}) }, starts: f.starts };
}
