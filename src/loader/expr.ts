/**
 * `if:` expressions (SPEC §4.1): `atom`, `atom <cmp> number`, `not expr`, or a list (AND). No OR.
 * An atom is a predicate name with optional arguments: `paths(migrations/**)`, `size`.
 */
import type { PredicateInputs } from "../vocab/types.ts";
import { PREDICATES } from "../vocab/predicates/index.ts";

export type Cmp = "<" | "<=" | ">" | ">=" | "==" | "!=";

export type Cond =
  | { kind: "atom"; pred: string; args: string[] }
  | { kind: "cmp"; pred: string; args: string[]; op: Cmp; value: number }
  | { kind: "not"; expr: Cond };

export type ParseResult = { ok: true; conds: Cond[] } | { ok: false; error: string };

const ATOM_RE = /^([a-z][a-z0-9-]*)(?:\(([^()]*)\))?\s*(?:(<=|>=|==|!=|<|>)\s*(-?[0-9]+(?:\.[0-9]+)?))?$/;

function parseOne(text: string): Cond | string {
  const t = text.trim();
  if (t === "") return "empty expression";
  if (t === "not") return "not needs an expression after it";
  const not = /^not\s+(.+)$/.exec(t);
  if (not) {
    const inner = parseOne(not[1]!);
    return typeof inner === "string" ? inner : { kind: "not", expr: inner };
  }
  const m = ATOM_RE.exec(t);
  if (!m) return `can't read ${JSON.stringify(t)}: write atom, atom <cmp> number, or not expr`;
  const pred = m[1]!;
  const mod = PREDICATES[pred];
  if (!mod) return `unknown predicate ${pred}`;
  const args = m[2] === undefined ? [] : m[2].split(",").map((a) => a.trim());
  if (args.some((a) => a === "")) return `${pred}: empty argument`;
  if (args.length < mod.args.min || args.length > mod.args.max) {
    const expected = mod.args.max === Infinity ? `at least ${mod.args.min}` : mod.args.min === mod.args.max ? `${mod.args.min}` : `${mod.args.min} to ${mod.args.max}`;
    const one = mod.args.max === 1 || (mod.args.max === Infinity && mod.args.min === 1);
    return `${pred} takes ${expected} argument${one ? "" : "s"}, got ${args.length}`;
  }
  if (m[3] !== undefined) {
    if (mod.type !== "number") return `${pred} is not a number: it can't be compared`;
    return { kind: "cmp", pred, args, op: m[3] as Cmp, value: Number(m[4]) };
  }
  if (mod.type === "number") return `${pred} is a number: compare it, e.g. ${pred} > 400`;
  return { kind: "atom", pred, args };
}

/** Parse an `if:` value (a string or a list of strings) into a list of conditions (AND). */
export function parseIf(expr: string | readonly string[]): ParseResult {
  const parts = typeof expr === "string" ? [expr] : expr;
  const conds: Cond[] = [];
  for (const p of parts) {
    const c = parseOne(p);
    if (typeof c === "string") return { ok: false, error: c };
    conds.push(c);
  }
  return { ok: true, conds };
}

/** The normal text of a condition, as pinned in the graph. */
export function condText(c: Cond): string {
  switch (c.kind) {
    case "not":
      return `not ${condText(c.expr)}`;
    case "atom":
      return c.args.length > 0 ? `${c.pred}(${c.args.join(", ")})` : c.pred;
    case "cmp":
      return `${c.args.length > 0 ? `${c.pred}(${c.args.join(", ")})` : c.pred} ${c.op} ${c.value}`;
  }
}

/** Whether a condition depends only on the policy (`policy`, `extends`), so the loader can decide it. */
export function isStatic(c: Cond): boolean {
  return c.kind === "not" ? isStatic(c.expr) : PREDICATES[c.pred]!.static;
}

/** Evaluate one condition. `undefined` when an input it needs is unknown. */
export function evalCond(c: Cond, inputs: PredicateInputs): boolean | undefined {
  switch (c.kind) {
    case "not": {
      const v = evalCond(c.expr, inputs);
      return v === undefined ? undefined : !v;
    }
    case "atom": {
      const v = PREDICATES[c.pred]!.eval(c.args, inputs);
      return v === undefined ? undefined : Boolean(v);
    }
    case "cmp": {
      const v = PREDICATES[c.pred]!.eval(c.args, inputs);
      if (typeof v !== "number") return undefined;
      switch (c.op) {
        case "<": return v < c.value;
        case "<=": return v <= c.value;
        case ">": return v > c.value;
        case ">=": return v >= c.value;
        case "==": return v === c.value;
        case "!=": return v !== c.value;
      }
    }
  }
}

/** Evaluate a list (AND): false if any is false, else unknown if any is unknown, else true. */
export function evalIf(conds: readonly Cond[], inputs: PredicateInputs): boolean | undefined {
  let unknown = false;
  for (const c of conds) {
    const v = evalCond(c, inputs);
    if (v === false) return false;
    if (v === undefined) unknown = true;
  }
  return unknown ? undefined : true;
}

/** Parse pinned `if` texts, which the loader already checked. Throws on a malformed one. */
export function parsePinnedIf(texts: readonly string[]): Cond[] {
  const r = parseIf(texts);
  if (!r.ok) throw new Error(`malformed pinned if: ${r.error}`);
  return r.conds;
}
