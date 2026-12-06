/** Step 2 of SPEC §4.2: apply team overlays, in file order. Overlays only tighten. Pure. */
import type { Json, Overlay, OverlayGoal, ProducerKey } from "../schema/index.ts";
import { parseDuration, PRODUCER_KEYS } from "../schema/index.ts";
import { type Cond, condText, evalCond, isStatic } from "./expr.ts";
import { normaliseIf } from "./resolve.ts";
import type { LimitsText, OverlayStatus, Refusal } from "./types.ts";
import { union, type Work, type WorkGoal } from "./work.ts";
import { grantsLooser, mergeGrants, type Grants } from "../vocab/grants.ts";
import { CAPABILITY_MODULES } from "../vocab/capabilities/index.ts";
import { capabilityOf } from "../schema/index.ts";

const isObject = (x: unknown): x is Record<string, Json> => typeof x === "object" && x !== null && !Array.isArray(x);

export interface PreparedOverlay {
  overlay: Overlay;
  index: number;
  label: string;
  header: string;
  /** Parsed overlay-level `if`; null when it doesn't parse (refused once, globally). */
  conds: Cond[] | null;
}

function onList(on: OverlayGoal["on"]): string[] {
  return on === undefined ? [] : typeof on === "string" ? [on] : [...on];
}

function producerOf(g: OverlayGoal): { kind: ProducerKey; name: string } | null {
  const kind = PRODUCER_KEYS.find((k) => g[k] !== undefined);
  return kind ? { kind, name: String(g[kind]) } : null;
}

function sameJson(a: Json, b: Json): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function minLimits(a: LimitsText, b: LimitsText): LimitsText {
  const out: LimitsText = { ...a };
  if (b.rework !== undefined) out.rework = a.rework === undefined ? b.rework : Math.min(a.rework, b.rework);
  for (const k of ["time", "wait"] as const) {
    const bv = b[k];
    if (bv === undefined) continue;
    const av = a[k];
    out[k] = av === undefined || parseDuration(bv) < parseDuration(av) ? bv : av;
  }
  return out;
}

/** Apply one overlay to a flattened policy, in place. Returns its status; refusals go to the sink. */
export function applyOverlay(work: Work, p: PreparedOverlay, refusals: Refusal[]): OverlayStatus {
  const status: OverlayStatus = { label: p.label, header: p.header, state: "applied", missing: [], decided: [], dynamicIf: [] };
  const conds = p.conds ?? [];
  const inputs = { policy: work.name, extends: work.chain };
  for (const c of conds) {
    if (isStatic(c)) status.decided.push({ text: condText(c), value: evalCond(c, inputs) === true });
    else status.dynamicIf.push(condText(c));
  }
  if (p.conds === null || status.decided.some((d) => !d.value)) {
    status.state = "off";
    return status;
  }

  const ogoals = Object.entries(p.overlay.goals ?? {});
  const added = new Set(ogoals.filter(([n, g]) => !work.goals.has(n) && producerOf(g) !== null).map(([n]) => n));
  for (const [name, g] of ogoals) {
    if (!work.goals.has(name) && producerOf(g) === null) status.missing.push(name);
    for (const ref of [...onList(g.on), ...(g.needs ?? [])]) {
      if (ref !== "base" && !work.goals.has(ref) && !added.has(ref) && !status.missing.includes(ref)) status.missing.push(ref);
    }
  }
  if (status.missing.length > 0) {
    status.state = "skipped";
    return status;
  }

  const where = (goal: string) => ({ policy: work.name, goal, file: p.header });
  const loosens = (goal: string, what: string) =>
    refusals.push({ code: "loosens", ...where(goal), message: `${work.name}: ${p.label} loosens ${goal}: ${what}` });

  for (const [name, g] of ogoals) {
    const prod = producerOf(g);
    const base = work.goals.get(name);
    if (!base) {
      const goal: WorkGoal = {
        name,
        producer: prod!,
        on: onList(g.on),
        needs: [...(g.needs ?? [])],
        source: [p.label],
      };
      if (g.rework !== undefined) goal.rework = g.rework;
      const own = normaliseIf(g.if, where(name), refusals) ?? [];
      const iff = [...status.dynamicIf, ...own];
      if (iff.length > 0) goal.if = iff;
      if (g.with !== undefined) goal.with = g.with;
      work.goals.set(name, goal);
      continue;
    }
    if (prod && (prod.kind !== base.producer.kind || prod.name !== base.producer.name)) {
      refusals.push({
        code: "producer-mismatch",
        ...where(name),
        message: `${work.name}: ${p.label} gives ${name} the producer ${prod.kind} ${prod.name}, but it is ${base.producer.kind} ${base.producer.name}`,
      });
      continue;
    }
    if (g.rework !== undefined && g.rework !== base.rework) {
      loosens(name, base.rework === undefined ? `adds rework ${g.rework} where a failure escalates` : `changes rework ${base.rework} to ${g.rework}`);
    }
    if (g.if !== undefined) loosens(name, "adds an if to an existing goal (it could turn it off)");
    base.on = union(base.on, onList(g.on));
    base.needs = union(base.needs, g.needs ?? []);
    if (g.with !== undefined) {
      const merged: Record<string, Json> = { ...(base.with ?? {}) };
      for (const [k, v] of Object.entries(g.with)) {
        const old = merged[k];
        // experiment: an overlay's `may` narrows the goal's grants or is refused (I10), whether the goal had one or not
        if (k === "may" && base.producer.kind === "by" && isObject(v) && (old === undefined || isObject(old))) {
          const ref = base.producer.name;
          const next = { ...(old ?? {}), ...v };
          const own = CAPABILITY_MODULES[capabilityOf(ref)]?.grants;
          const looser = own ? grantsLooser(mergeGrants(own, (old ?? {}) as Partial<Grants>), mergeGrants(own, next as Partial<Grants>)) : [];
          if (looser.length > 0) loosens(name, `loosens its grants: ${looser.join("; ")}`);
          else merged[k] = next;
          continue;
        }
        if (old === undefined) merged[k] = v;
        // a by: goal's orientation text: the overlay's goes after the goal's, as its own paragraph (SPEC §4.2)
        else if (k === "do" && base.producer.kind === "by" && typeof old === "string" && typeof v === "string") {
          if (!old.split("\n\n").includes(v)) merged[k] = `${old}\n\n${v}`;
        } else if (Array.isArray(old) && Array.isArray(v)) {
          const out = [...old];
          for (const x of v) if (!out.some((y) => sameJson(x, y))) out.push(x);
          merged[k] = out;
        } else if (!sameJson(old, v)) loosens(name, `changes with.${k}`);
      }
      base.with = merged;
    }
    if (!base.source.includes(p.label)) base.source.push(p.label);
  }
  if (p.overlay.limits) work.limits = minLimits(work.limits, p.overlay.limits);
  return status;
}
