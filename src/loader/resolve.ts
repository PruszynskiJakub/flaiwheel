/**
 * Steps 1 and 2 of SPEC §4.2: resolve `extends`, then apply `without`. Pure.
 * Also turns each goal entry into the loader's working form, refusing what is wrong with one entry on its own
 * (by-only keys, `with:` on a `by:` goal, what a `by:` goal delivers).
 */
import type { Delivers, PolicyFile, PolicyGoal } from "../schema/index.ts";
import { FILE_NAME_RE, KEYWORDS } from "../schema/index.ts";
import { condText, parseIf } from "./expr.ts";
import type { Refusal, Warning } from "./types.ts";
import { cloneGoal, type Work, type WorkGoal } from "./work.ts";

export interface PolicySource {
  file: PolicyFile;
  label: string;
  /** For a home policy with a built-in's name: that built-in, which `extends: <its own name>` means. */
  replaced?: PolicySource;
}

/** The keys only a `by:` goal takes (SPEC §4.1). */
const BY_ONLY = ["commits", "findings", "files", "skills", "do"] as const;

export function normaliseIf(
  expr: string | readonly string[] | undefined,
  where: { policy: string; goal?: string; file?: string },
  refusals: Refusal[],
): string[] | undefined {
  if (expr === undefined) return undefined;
  const r = parseIf(expr);
  if (!r.ok) {
    const at = where.goal ? `goal ${where.goal}: ` : "";
    refusals.push({ code: "if", ...where, message: `${where.policy}: ${at}if: ${r.error}` });
    return typeof expr === "string" ? [expr] : [...expr];
  }
  return r.conds.map(condText);
}

/** What a `by:` goal entry delivers, refusing a malformed `files:` and the delivery rules of SPEC §4.1. */
function deliversOf(name: string, g: PolicyGoal, label: string, policy: string, refusals: Refusal[]): Delivers {
  const where = { policy, goal: name, file: label };
  const refuse = (code: Refusal["code"], what: string) => refusals.push({ code, ...where, message: `${policy}: goal ${name} (${label}): ${what}` });
  const out: Delivers = {};
  if (g.commits === true) out.commits = true;
  if (g.findings === true) out.findings = true;
  if (g.files !== undefined) {
    const f = g.files;
    if (!Array.isArray(f)) refuse("files-not-list", `files: is not a list (write files: [${typeof f === "string" ? f : "<name>"}])`);
    else if (f.length === 0) refuse("files-not-list", "files: is an empty list");
    else {
      const bad = f.filter((x) => typeof x !== "string" || !FILE_NAME_RE.test(x));
      if (bad.length > 0) refuse("files-not-list", `files: must list plain file names (${bad.map((x) => JSON.stringify(x)).join(", ")})`);
      else out.files = [...(f as string[])];
    }
  }
  if (out.commits && out.findings) refuse("commits-and-findings", "has both commits: true and findings: true; a goal delivers one of them");
  if (!out.commits && !out.findings && g.files === undefined) {
    refuse("delivers-nothing", "delivers nothing; a by: goal has commits: true, findings: true or files:");
  }
  return out;
}

export function goalFromFile(name: string, g: PolicyGoal, label: string, policy: string, refusals: Refusal[]): WorkGoal {
  const keyword = KEYWORDS.find((k) => g[k] !== undefined)!;
  const where = { policy, goal: name, file: label };
  const refuse = (code: Refusal["code"], what: string) => refusals.push({ code, ...where, message: `${policy}: goal ${name} (${label}): ${what}` });
  const on = g.on === undefined ? [] : typeof g.on === "string" ? [g.on] : [...g.on];
  const out: WorkGoal = { name, keyword, target: String(g[keyword]), on, needs: [...(g.needs ?? [])], source: label };
  if (keyword === "by") {
    const d = deliversOf(name, g, label, policy, refusals);
    if (Object.keys(d).length > 0) out.delivers = d;
    if (g.skills !== undefined) out.skills = [...g.skills];
    if (g.do !== undefined) out.do = g.do;
    if (g.with !== undefined) refuse("with-on-by", `with: is refused on a by: goal (${Object.keys(g.with).join(", ") || "empty"})`);
  } else {
    const extra = BY_ONLY.filter((k) => g[k] !== undefined);
    if (extra.length > 0) refuse("by-only-key", `${extra.join(", ")} ${extra.length === 1 ? "is" : "are"} only for a by: goal, not ${keyword}:`);
    if (g.with !== undefined) out.with = g.with;
  }
  if (g.rework !== undefined) out.rework = g.rework;
  const iff = normaliseIf(g.if, where, refusals);
  if (iff) out.if = iff;
  return out;
}

/** The source `extends:` names: its own name means the built-in a home policy replaced. */
function parentOf(name: string, src: PolicySource, files: ReadonlyMap<string, PolicySource>): PolicySource | undefined {
  const ext = src.file.extends;
  if (ext === undefined) return undefined;
  if (ext === name) return src.replaced;
  return files.get(ext);
}

/**
 * Flatten one policy through its `extends` chain. Returns null when it can't (unknown parent, cycle).
 * A child's goal replaces the parent's whole, in the parent's position; a new goal comes after the parent's;
 * child limit keys replace the parent's; `starts`, `done` and `if` are inherited when the child doesn't write them.
 * Then `without` removes goals, and every reference to them.
 */
export function resolvePolicy(
  name: string,
  src: PolicySource,
  files: ReadonlyMap<string, PolicySource>,
  refusals: Refusal[],
  warnings: Warning[],
  stack: string[] = [],
): Work | null {
  const f = src.file;
  const top = stack.length === 0;
  const refuse = (code: Refusal["code"], what: string) => {
    if (top) refusals.push({ code, policy: name, file: src.label, message: `${name} (${src.label}): ${what}` });
  };
  if (stack.includes(src.label)) {
    refuse("extends", `extends cycle: ${[...stack, src.label].join(" -> ")}`);
    return null;
  }
  let parent: Work | null = null;
  if (f.extends !== undefined) {
    const psrc = parentOf(name, src, files);
    if (!psrc) {
      refuse("extends", f.extends === name ? `extends itself, and there is no built-in ${name}` : `extends unknown policy ${f.extends}`);
      return null;
    }
    const chain = [...stack, src.label];
    parent = resolvePolicy(f.extends, psrc, files, [], [], chain);
    if (!parent) {
      // a cycle through this policy, or a parent that is broken on its own (refused under its own name)
      let p: PolicySource | undefined = psrc;
      let pname = f.extends;
      const seen = [src.label];
      while (p && !seen.includes(p.label)) {
        seen.push(p.label);
        const next = p.file.extends;
        if (next === undefined) break;
        const q = parentOf(pname, p, files);
        pname = next;
        p = q;
      }
      const cycle = p !== undefined && seen.includes(p.label);
      refuse("extends", cycle ? `extends cycle: ${[...seen, p!.label].join(" -> ")}` : `its parent ${f.extends} can't be flattened`);
      return null;
    }
  }

  const goals = new Map<string, WorkGoal>();
  if (parent) for (const [k, g] of parent.goals) goals.set(k, cloneGoal(g));
  const own: Refusal[] = [];
  for (const [gname, g] of Object.entries(f.goals ?? {})) goals.set(gname, goalFromFile(gname, g, src.label, name, own));
  if (top) refusals.push(...own);

  const work: Work = {
    name,
    file: src.label,
    goals,
    done: [...(f.done ?? parent?.done ?? [])],
    limits: { ...(parent?.limits ?? {}), ...(f.limits ?? {}) },
    chain: parent ? [parent.name, ...parent.chain] : [],
    sources: [...(parent?.sources ?? []), src.label],
  };
  const starts = f.starts ?? parent?.starts;
  if (starts !== undefined) work.starts = starts;
  const ifs: Refusal[] = [];
  const iff = f.if !== undefined ? normaliseIf(f.if, { policy: name, file: src.label }, ifs) : parent?.if;
  if (top) refusals.push(...ifs);
  if (iff) work.if = iff;

  if (f.without !== undefined) {
    if (!parent) {
      refuse("without", "without needs extends");
    } else {
      const parentSize = parent.goals.size;
      const removed: string[] = [];
      for (const w of f.without) {
        if (!parent.goals.has(w)) {
          refuse("without", `without names ${w}, which ${parent.name} doesn't have`);
          continue;
        }
        goals.delete(w);
        removed.push(w);
      }
      // references to a removed goal go with it
      for (const g of goals.values()) {
        g.on = g.on.filter((x) => !removed.includes(x));
        g.needs = g.needs.filter((x) => !removed.includes(x));
      }
      work.done = work.done.filter((x) => !removed.includes(x));
      if (top && removed.length * 3 > parentSize) {
        warnings.push({
          code: "without-third",
          policy: name,
          file: src.label,
          message: `${name} (${src.label}): without removes ${removed.length} of ${parent.name}'s ${parentSize} goals (more than a third)`,
        });
      }
    }
  }
  return work;
}
