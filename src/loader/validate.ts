/** Step 4 of SPEC §4.2 for one policy: refusals, each saying what to add or change. Pure. */
import type { ExecutorEntry } from "../schema/index.ts";
import { formatZodError, MAKE_CODE, MAKE_FINDINGS, REDO_TOKENS } from "../schema/index.ts";
import { ACTIONS as ACTIONS } from "../vocab/actions/index.ts";
import { WAITS as WAITS } from "../vocab/waits/index.ts";
import { STARTS } from "../vocab/starts/index.ts";
import { checkExecutors } from "./executors.ts";
import { graphOrder } from "./order.ts";
import { effectiveRedoWhen, isRedoToken, redoRuleOf, sortOf, sortText, verbText } from "./redo-when.ts";
import type { Refusal, Warning } from "./types.ts";
import { requiresClosure, type Work, type WorkGoal } from "./work.ts";

export interface ValidateContext {
  /** The names under `repo.yaml` `checks:`. */
  checks: readonly string[];
  /** `repo.yaml` `executors:`; absent when repo.yaml is refused (no executor refusals then). */
  executors?: Readonly<Record<string, ExecutorEntry>>;
}

/** The words that are about the code: a goal that names one must require a `make: $code` goal. */
const CODE_TOKENS: readonly string[] = ["$change", "$files", "$branch"];

/** Refusals and warnings for one policy, and its graph order when there is no cycle. */
export function validateWork(work: Work, ctx: ValidateContext): { refusals: Refusal[]; warnings: Warning[]; order: string[] | null } {
  const refusals: Refusal[] = [];
  const warnings: Warning[] = [];
  const P = work.name;
  const refusePolicy = (code: Refusal["code"], what: string) =>
    refusals.push({ code, policy: P, file: work.file, message: `${P} (${work.file}): ${what}` });
  const refuse = (code: Refusal["code"], g: WorkGoal, what: string) =>
    refusals.push({ code, policy: P, goal: g.name, file: work.file, message: `${P}: goal ${g.name} (${work.file}): ${what}` });

  // starts
  for (const [name, params] of Object.entries(work.starts)) {
    const s = STARTS[name];
    if (!s) refusePolicy("starts", `starts names unknown entry ${name}`);
    else {
      const r = s.params.safeParse(params);
      if (!r.success) refusePolicy("starts", `starts.${name}: ${formatZodError(r.error)}`);
    }
  }

  // done
  if (work.done.length === 0) refusePolicy("done", "done names no goal");
  for (const d of work.done) if (!work.goals.has(d)) refusePolicy("unknown-goal", `done names unknown goal ${d}`);

  const codeGoals = [...work.goals.values()].filter((g) => g.kind === "ai" && g.make?.includes(MAKE_CODE)).map((g) => g.name);

  for (const g of work.goals.values()) {
    // the thing the verb names
    if (g.kind === "action" && !ACTIONS[g.target]) {
      refuse("unknown-action", g, `unknown action $${g.target} (actions: ${Object.keys(ACTIONS).map((k) => `$${k}`).join(", ")})`);
    }
    if (g.kind === "wait" && !WAITS[g.target]) {
      refuse("unknown-wait", g, `unknown wait $${g.target} (waits: ${Object.keys(WAITS).map((k) => `$${k}`).join(", ")})`);
    }
    if (g.kind === "check" && !ctx.checks.includes(g.target)) {
      refuse("unknown-check", g, `unknown check ${g.target} (repo.yaml checks: ${ctx.checks.join(", ") || "none"})`);
    }

    // with: an action's settings (off an action it is refused when the goal is read)
    if (g.kind === "action") {
      const params = ACTIONS[g.target]?.params;
      if (params) {
        const r = params.safeParse(g.with ?? {});
        if (!r.success) refuse("unknown-with", g, `with: ${formatZodError(r.error)}`);
      }
    }

    // names that point nowhere
    for (const ref of g.requires) if (!work.goals.has(ref)) refuse("unknown-goal", g, `requires names unknown goal ${ref}`);
    if (g.ifFails !== undefined && !work.goals.has(g.ifFails)) refuse("unknown-goal", g, `if-fails names unknown goal ${g.ifFails}`);

    // redo-when: checked against the verb's rule (SPEC §5)
    if (g.kind !== "action" || ACTIONS[g.target]) redoWhenProblems(g, work, (what, code = "redo-when") => refuse(code, g, what));

    // structure: what redo-when names must be required; what is about the code must require the code
    const eff = effectiveRedoWhen(g);
    const closure = requiresClosure(work.goals, g.name);
    for (const ref of eff) {
      if (isRedoToken(ref) || !work.goals.has(ref) || closure.has(ref)) continue;
      refuse("requires-missing", g, `redo-when names ${ref}, which it doesn't require; add ${ref} to requires`);
    }
    const about = eff.filter((t) => CODE_TOKENS.includes(t));
    if (g.make?.includes(MAKE_FINDINGS) && !g.make.includes(MAKE_CODE)) about.unshift("make: $findings");
    // a goal that makes $code is the code itself (its redo-when has its own rule): it needs no other code goal
    const others = codeGoals.filter((c) => c !== g.name);
    if (about.length > 0 && !g.make?.includes(MAKE_CODE) && !others.some((c) => closure.has(c))) {
      const add = others.length > 0 ? `add ${others.join(" or ")} (make: $code) to requires` : "add a make: $code goal and require it";
      const what = about.map((t) => (t.startsWith("make") ? t : `redo-when ${t}`)).join(", ");
      refuse("needs-code", g, `${what} is about the code, but nothing it requires makes $code; ${add}`);
    }

    // if-fails: the AI goal that fixes it: the code, or what it is redone on
    if (g.ifFails !== undefined) {
      const x = work.goals.get(g.ifFails);
      if (x && x.kind !== "ai") {
        refuse("if-fails", g, `if-fails: ${x.name} is ${verbText(x)}; the goal that fixes a failure is an AI goal (make:)`);
      } else if (x && !x.make?.includes(MAKE_CODE) && !eff.includes(x.name)) {
        refuse(
          "if-fails",
          g,
          `if-fails: ${x.name} neither makes $code nor is named in ${g.name}'s redo-when (${eff.join(", ") || "nothing"}); name a make: $code goal, or add ${x.name} to redo-when`,
        );
      }
    }
  }

  // executors
  if (ctx.executors) refusals.push(...checkExecutors(ctx.executors, [...work.goals.values()], P, work.file));

  // cycle and order
  const ord = graphOrder(work.goals);
  if (!ord.ok) refusePolicy("cycle", `cycle: ${ord.cycle.join(" -> ")}`);

  // dangling: no done goal reaches it through requires
  const reached = new Set<string>();
  const stack = work.done.filter((d) => work.goals.has(d));
  while (stack.length > 0) {
    const n = stack.pop()!;
    if (reached.has(n)) continue;
    reached.add(n);
    for (const d of work.goals.get(n)!.requires) if (work.goals.has(d)) stack.push(d);
  }
  for (const g of work.goals.values()) {
    if (!reached.has(g.name)) refuse("dangling", g, "dangling: no done goal requires it; add it to a goal's requires or to done");
  }

  return { refusals, warnings, order: ord.ok ? ord.order : null };
}

/** The refusals of one goal's written `redo-when:` against its verb's rule; a left-out field is the default. */
function redoWhenProblems(g: WorkGoal, work: Work, refuse: (what: string, code?: Refusal["code"]) => void): void {
  if (g.redoWhen === undefined) {
    const rule = redoRuleOf(g);
    if (rule.default === undefined && ((rule.minGoals ?? 0) > 0 || rule.nonEmpty || (rule.required?.length ?? 0) > 0)) {
      refuse(`redo-when: is needed; ${verbText(g)} takes ${rule.allowed}`);
    }
    return;
  }
  const rule = redoRuleOf(g);
  const takes = `${verbText(g)} takes ${rule.allowed}`;
  const list = g.redoWhen;
  const tokens: string[] = [];
  let goals = 0;
  let bad = false;
  for (const ref of new Set(list)) {
    if (ref.startsWith("$")) {
      if (!isRedoToken(ref)) {
        refuse(`redo-when: ${ref} is no flaiwheel word (${REDO_TOKENS.join(", ")}); ${takes}`);
        bad = true;
      } else if (!rule.tokens.includes(ref)) {
        refuse(`redo-when: ${ref} is refused; ${takes}`);
        bad = true;
      } else tokens.push(ref);
      continue;
    }
    const x = work.goals.get(ref);
    if (!x) {
      const hint = isRedoToken(`$${ref}`) ? `; flaiwheel's own words take a $: $${ref}` : "";
      refuse(`redo-when names unknown goal ${ref}${hint}`, "unknown-goal");
      bad = true;
      continue;
    }
    const s = sortOf(x);
    if (!rule.goals.includes(s)) {
      refuse(`redo-when: ${ref} is ${sortText(s)}, which is refused; ${takes}`);
      bad = true;
      continue;
    }
    goals++;
  }
  const twice = list.filter((x, i) => list.indexOf(x) !== i);
  if (twice.length > 0) refuse(`redo-when names ${[...new Set(twice)].join(", ")} twice`);
  if (bad) return;
  const missing = rule.exact ? rule.tokens.filter((t) => !tokens.includes(t)) : (rule.required ?? []).filter((t) => !tokens.includes(t));
  if (missing.length > 0) refuse(`redo-when: ${missing.join(", ")} is missing; ${takes}`);
  else if (rule.minGoals !== undefined && goals < rule.minGoals) refuse(`redo-when names too few goals; ${takes}`);
  else if (rule.maxGoals !== undefined && goals > rule.maxGoals) refuse(`redo-when names too many goals; ${takes}`);
  else if (rule.nonEmpty && list.length === 0) refuse(`redo-when names nothing; ${takes}`);
}
