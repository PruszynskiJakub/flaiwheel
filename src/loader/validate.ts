/** Step 3 and 4 of SPEC §4.2 for one flattened policy: refusals and warnings. Pure. */
import { capabilityOf } from "../schema/index.ts";
import { CAPABILITY_MODULES } from "../vocab/capabilities/index.ts";
import { goalModuleRefusals } from "../vocab/capabilities/goal.ts";
import { DOORS } from "../vocab/doors/index.ts";
import { TRIGGERS } from "../vocab/triggers/index.ts";
import { formatZodError } from "../schema/index.ts";
import { graphOrder } from "./order.ts";
import { producerRules, producerText } from "./producers.ts";
import type { Refusal, Warning } from "./types.ts";
import { depsOf, type Work } from "./work.ts";

export interface ValidateContext {
  checks: readonly string[];
}

/** Refusals and warnings for one flattened policy, and its graph order when there is no cycle. */
export function validateWork(work: Work, ctx: ValidateContext): { refusals: Refusal[]; warnings: Warning[]; order: string[] | null } {
  const refusals: Refusal[] = [];
  const warnings: Warning[] = [];
  const P = work.name;
  const refuse = (code: Refusal["code"], message: string, goal?: string) =>
    refusals.push({ code, policy: P, ...(goal ? { goal } : {}), message: `${P}: ${message}` });

  // starts
  if (work.starts) {
    for (const [tname, params] of Object.entries(work.starts)) {
      const t = TRIGGERS[tname];
      if (!t) refuse("unknown-module", `starts names unknown trigger ${tname}`);
      else {
        const r = t.params.safeParse(params);
        if (!r.success) refuse("starts", `starts.${tname}: ${formatZodError(r.error)}`);
      }
    }
  }

  // done
  if (work.done.length === 0) refuse("done", "done names no goal");
  for (const d of work.done) if (!work.goals.has(d)) refuse("unknown-goal", `done names unknown goal ${d}`);

  for (const g of work.goals.values()) {
    const rules = producerRules(g.producer);
    // modules, checks, params
    if (!rules) refuse("unknown-module", `goal ${g.name}: unknown ${g.producer.kind === "door" ? "door" : "observation"} ${g.producer.name}`, g.name);
    if (g.producer.kind === "run" && !ctx.checks.includes(g.producer.name)) {
      refuse("unknown-check", `goal ${g.name}: unknown check ${g.producer.name} (repo.yaml checks: ${ctx.checks.join(", ") || "none"})`, g.name);
    }
    const params = g.producer.kind === "door" ? DOORS[g.producer.name]?.params : g.producer.kind === "by" ? CAPABILITY_MODULES[capabilityOf(g.producer.name)]?.params : undefined;
    if (params) {
      const r = params.safeParse(g.with ?? {});
      if (!r.success) refuse("unknown-with", `goal ${g.name}: with: ${formatZodError(r.error)}`, g.name);
      // experiment: the goal's grants and product params, against the invariants (src/vocab/grants.ts)
      else if (g.producer.kind === "by") for (const why of goalModuleRefusals(g.producer.name, g.with)) refuse("grants", `goal ${g.name}: ${why}`, g.name);
    } else if (g.with !== undefined && Object.keys(g.with).length > 0) {
      refuse("unknown-with", `goal ${g.name}: ${producerText(g.producer)} takes no with: (${Object.keys(g.with).join(", ")})`, g.name);
    }

    // references
    for (const ref of [...g.on, ...g.needs]) {
      if (ref === "base" && g.on.includes(ref)) continue;
      if (!work.goals.has(ref)) refuse("unknown-goal", `goal ${g.name} names unknown goal ${ref}`, g.name);
    }

    // views of on:
    if (rules) {
      for (const t of g.on) {
        if (t === "base") {
          if (!rules.readsBase) refuse("on-kind", `goal ${g.name}: ${producerText(g.producer)} can't be on base`, g.name);
          continue;
        }
        const target = work.goals.get(t);
        const trules = target ? producerRules(target.producer) : null;
        if (!trules) continue;
        if (rules.reads[trules.product] === undefined) {
          refuse("on-kind", `goal ${g.name}: ${producerText(g.producer)} can't read ${t}'s product (${trules.product})`, g.name);
        }
      }
    }

    // warnings
    for (const t of g.on) {
      if (g.needs.includes(t)) {
        warnings.push({ code: "on-and-needs", policy: P, goal: g.name, message: `${P}: goal ${g.name} writes both on: ${t} and needs: [${t}]` });
      }
      // an off target has no product, so a goal on: it stays blocked unless its own if: switches it off too
      const target = work.goals.get(t);
      const tif = target?.if ?? [];
      const own = g.if ?? [];
      if (tif.length > 0 && !tif.every((c) => own.includes(c))) {
        warnings.push({
          code: "on-conditional",
          policy: P,
          goal: g.name,
          message: `${P}: goal ${g.name} is on: ${t}, which has if: ${tif.join(", ")}; when ${t} is off, ${g.name} stays blocked`,
        });
      }
    }
  }

  // rework: the capability must make the product kind of something the goal stands on (or the goal itself),
  // so a builder reworks a goal on observed code too (fanout-goals §4.3); a skill ref must be a `by:` producer exactly
  for (const g of work.goals.values()) {
    if (g.rework === undefined) continue;
    const ref = g.rework;
    const skilled = ref.includes("/");
    const kind = CAPABILITY_MODULES[capabilityOf(ref)]?.product;
    const upstream = new Set<string>();
    const stack = [g.name];
    while (stack.length > 0) {
      const n = stack.pop()!;
      if (upstream.has(n) || !work.goals.has(n)) continue;
      upstream.add(n);
      stack.push(...depsOf(work.goals.get(n)!));
    }
    const ok = [...upstream].some((n) => {
      const p = work.goals.get(n)!.producer;
      if (skilled) return p.kind === "by" && p.name === ref;
      return kind !== undefined && producerRules(p)?.product === kind;
    });
    if (!ok) {
      const what = skilled ? `no goal ${g.name} stands on is by: ${ref}` : `nothing ${g.name} stands on makes ${kind ?? "a product"}`;
      refuse("rework", `goal ${g.name}: rework ${ref}: ${what}`, g.name);
    }
  }

  // cycle and order
  const ord = graphOrder(work.goals);
  if (!ord.ok) refuse("cycle", `cycle: ${ord.cycle.join(" -> ")}`);

  // dangling: nothing needs it and no done goal reaches it
  const reached = new Set<string>();
  const stack = work.done.filter((d) => work.goals.has(d));
  while (stack.length > 0) {
    const n = stack.pop()!;
    if (reached.has(n)) continue;
    reached.add(n);
    for (const d of depsOf(work.goals.get(n)!)) if (work.goals.has(d)) stack.push(d);
  }
  for (const n of work.goals.keys()) {
    if (!reached.has(n)) refuse("dangling", `goal ${n} is dangling: nothing needs it and no done goal reaches it`, n);
  }

  return { refusals, warnings, order: ord.ok ? ord.order : null };
}
