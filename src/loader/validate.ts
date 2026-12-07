/** Steps 3 and 4 of SPEC §4.2 for one flattened policy: refusals and warnings. Pure. */
import type { ExecutorEntry } from "../schema/index.ts";
import { formatZodError } from "../schema/index.ts";
import { DOORS } from "../vocab/doors/index.ts";
import { OBSERVATIONS } from "../vocab/observations/index.ts";
import { STARTS } from "../vocab/starts/index.ts";
import { checkExecutors } from "./executors.ts";
import { makesOf, recordedAt } from "./keywords.ts";
import { graphOrder } from "./order.ts";
import type { Refusal, Warning } from "./types.ts";
import { depsOf, type Work, type WorkGoal } from "./work.ts";

export interface ValidateContext {
  /** The names under `repo.yaml` `checks:`. */
  checks: readonly string[];
  /** `repo.yaml` `executors:`; absent when repo.yaml is refused (no executor refusals then). */
  executors?: Readonly<Record<string, ExecutorEntry>>;
}

/** How a goal reads in a message: `review` → `by reviewer`, `pr` → `door open-pr`. */
function keywordText(g: WorkGoal): string {
  return `${g.keyword} ${g.target}`;
}

/** Refusals and warnings for one flattened policy, and its graph order when there is no cycle. */
export function validateWork(work: Work, ctx: ValidateContext): { refusals: Refusal[]; warnings: Warning[]; order: string[] | null } {
  const refusals: Refusal[] = [];
  const warnings: Warning[] = [];
  const P = work.name;
  const refusePolicy = (code: Refusal["code"], what: string) =>
    refusals.push({ code, policy: P, file: work.file, message: `${P} (${work.file}): ${what}` });
  const refuse = (code: Refusal["code"], g: WorkGoal, what: string) =>
    refusals.push({ code, policy: P, goal: g.name, file: g.source, message: `${P}: goal ${g.name} (${g.source}): ${what}` });

  // starts
  if (work.starts) {
    for (const [name, params] of Object.entries(work.starts)) {
      const s = STARTS[name];
      if (!s) refusePolicy("starts", `starts names unknown entry ${name}`);
      else {
        const r = s.params.safeParse(params);
        if (!r.success) refusePolicy("starts", `starts.${name}: ${formatZodError(r.error)}`);
      }
    }
  }

  // done
  if (work.done.length === 0) refusePolicy("done", "done names no goal");
  for (const d of work.done) if (!work.goals.has(d)) refusePolicy("unknown-goal", `done names unknown goal ${d}`);

  for (const g of work.goals.values()) {
    // the thing the keyword names
    if (g.keyword === "door" && !DOORS[g.target]) {
      refuse("unknown-door", g, `unknown door ${g.target} (doors: ${Object.keys(DOORS).join(", ")})`);
    }
    if (g.keyword === "observe" && !OBSERVATIONS[g.target]) {
      refuse("unknown-observe", g, `unknown observe entry ${g.target} (observe: ${Object.keys(OBSERVATIONS).join(", ")})`);
    }
    if (g.keyword === "check" && !ctx.checks.includes(g.target)) {
      refuse("unknown-check", g, `unknown check ${g.target} (repo.yaml checks: ${ctx.checks.join(", ") || "none"})`);
    }

    // with: (on a by: goal it is refused when the goal is read from its file)
    if (g.keyword !== "by") {
      const params = g.keyword === "door" ? DOORS[g.target]?.params : undefined;
      const known = g.keyword !== "door" || DOORS[g.target] !== undefined;
      if (params) {
        const r = params.safeParse(g.with ?? {});
        if (!r.success) refuse("unknown-with", g, `with: ${formatZodError(r.error)}`);
      } else if (known && g.with !== undefined && Object.keys(g.with).length > 0) {
        refuse("unknown-with", g, `${keywordText(g)} takes no with: (${Object.keys(g.with).join(", ")})`);
      }
    }

    // references
    for (const ref of g.on) {
      if (ref === "base") continue;
      if (!work.goals.has(ref)) refuse("unknown-goal", g, `on: names unknown goal ${ref}`);
    }
    for (const ref of g.needs) {
      if (!work.goals.has(ref)) refuse("unknown-goal", g, `needs: names unknown goal ${ref}`);
    }
    if (g.rework !== undefined && !work.goals.has(g.rework)) refuse("unknown-goal", g, `rework: names unknown goal ${g.rework}`);

    // which version each on: target is recorded at (SPEC §5)
    if (makesOf(g) !== null) {
      for (const t of g.on) {
        if (t === "base") {
          if (recordedAt(g, "base") === null) refuse("on-kind", g, `${keywordText(g)} can't be on: base`);
          continue;
        }
        const target = work.goals.get(t);
        if (!target) continue;
        const makes = makesOf(target);
        if (makes === null) continue;
        if (recordedAt(g, target) === null) refuse("on-kind", g, `${keywordText(g)} can't be on: ${t}, which makes ${makes}`);
      }
    }

    // warnings
    for (const t of g.on) {
      if (g.needs.includes(t)) {
        warnings.push({ code: "on-and-needs", policy: P, goal: g.name, file: g.source, message: `${P}: goal ${g.name} (${g.source}): writes both on: ${t} and needs: [${t}]` });
      }
    }
  }

  // rework: a by: goal that commits, or the goal that makes what the failed goal is on:
  for (const g of work.goals.values()) {
    if (g.rework === undefined) continue;
    const x = work.goals.get(g.rework);
    if (!x) continue;
    if (x.keyword !== "by") {
      refuse("rework", g, `rework: ${x.name} is ${keywordText(x)}; a rework goal is a by: goal`);
      continue;
    }
    if (x.delivers?.commits !== true && !g.on.includes(x.name)) {
      refuse("rework", g, `rework: ${x.name} neither has commits: true nor makes what ${g.name} is on: (${g.on.join(", ") || "nothing"})`);
    }
  }

  // executors
  if (ctx.executors) refusals.push(...checkExecutors(ctx.executors, [...work.goals.values()], P));

  // cycle and order
  const ord = graphOrder(work.goals);
  if (!ord.ok) refusePolicy("cycle", `cycle: ${ord.cycle.join(" -> ")}`);

  // dangling: nothing needs it and no done goal reaches it
  const reached = new Set<string>();
  const stack = work.done.filter((d) => work.goals.has(d));
  while (stack.length > 0) {
    const n = stack.pop()!;
    if (reached.has(n)) continue;
    reached.add(n);
    for (const d of depsOf(work.goals.get(n)!)) if (work.goals.has(d)) stack.push(d);
  }
  for (const g of work.goals.values()) {
    if (!reached.has(g.name)) refuse("dangling", g, "dangling: nothing needs it and no done goal reaches it");
  }

  return { refusals, warnings, order: ord.ok ? ord.order : null };
}
