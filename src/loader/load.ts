/**
 * Files to flat goal graphs (SPEC §4.2): collect the built-ins and the home's policies, resolve `extends` and
 * `without`, refuse and warn, order, and check precedence between `starts`. Pure.
 */
import type { RepoFile } from "../schema/index.ts";
import { FlatGraph, formatZodError } from "../schema/index.ts";
import { STARTS } from "../vocab/starts/index.ts";
import { toFlatGraph } from "./flat.ts";
import { parsePolicy, parseRepo } from "./parse.ts";
import { type PolicySource, resolvePolicy } from "./resolve.ts";
import type { LoadedPolicy, LoadInput, LoadResult, Refusal, Warning } from "./types.ts";
import { validateWork } from "./validate.ts";

/**
 * Step 1: the built-ins, then the home's policies. A home policy with a built-in's name takes the built-in's place
 * (and keeps it as what `extends: <own name>` means); two home policies with one name are a load error.
 */
function collect(input: LoadInput, refusals: Refusal[]): Map<string, PolicySource> {
  const files = new Map<string, PolicySource>();
  for (const src of input.builtins) {
    const pp = parsePolicy(src);
    if (!pp.ok) {
      refusals.push(...pp.refusals);
      continue;
    }
    files.set(pp.value.policy, { file: pp.value, label: src.label });
  }
  const home = new Map<string, string>();
  for (const src of input.policies ?? []) {
    const pp = parsePolicy(src);
    if (!pp.ok) {
      refusals.push(...pp.refusals);
      continue;
    }
    const name = pp.value.policy;
    const prev = home.get(name);
    if (prev !== undefined) {
      refusals.push({ code: "duplicate-policy", policy: name, file: src.label, message: `${name}: defined twice in the home (${prev}, ${src.label})` });
      continue;
    }
    home.set(name, src.label);
    const builtin = files.get(name);
    files.set(name, { file: pp.value, label: src.label, ...(builtin ? { replaced: builtin } : {}) });
  }
  return files;
}

export function loadPolicies(input: LoadInput): LoadResult {
  const refusals: Refusal[] = [];
  const warnings: Warning[] = [];

  let repo: RepoFile | undefined;
  const rp = parseRepo(input.repo);
  if (rp.ok) repo = rp.value;
  else refusals.push(...rp.refusals);
  const checks = repo ? Object.keys(repo.checks) : [];

  const files = collect(input, refusals);

  const policies: LoadedPolicy[] = [];
  const parents = new Map<string, string | undefined>();
  for (const [name, src] of files) {
    const r: Refusal[] = [];
    const w: Warning[] = [];
    const loaded: LoadedPolicy = { name, source: src.label, base: true, refused: false, limitsText: {} };
    const work = resolvePolicy(name, src, files, r, w);
    if (work) {
      loaded.base = work.starts === undefined;
      loaded.limitsText = work.limits;
      const v = validateWork(work, { checks, ...(repo ? { executors: repo.executors } : {}) });
      r.push(...v.refusals);
      w.push(...v.warnings);
      if (v.order) {
        const graph = toFlatGraph(work, v.order);
        const check = FlatGraph.safeParse(graph);
        if (check.success) loaded.graph = check.data;
        else r.push({ code: "parse", policy: name, file: src.label, message: `${name}: the flattened graph is invalid: ${formatZodError(check.error)}` });
      }
    }
    // `extends: <own name>` is the built-in it replaced, which is not loaded on its own
    parents.set(name, src.file.extends === name ? undefined : src.file.extends);
    loaded.refused = r.length > 0;
    refusals.push(...r);
    warnings.push(...w);
    policies.push(loaded);
  }

  // a child of a refused policy is refused too
  for (const p of policies) {
    if (p.refused) continue;
    const seen = new Set<string>([p.name]);
    for (let a = parents.get(p.name); a !== undefined && !seen.has(a); a = parents.get(a)) {
      seen.add(a);
      if (policies.find((q) => q.name === a)?.refused) {
        p.refused = true;
        refusals.push({ code: "extends", policy: p.name, file: p.source, message: `${p.name} (${p.source}): its parent ${a} is refused` });
        break;
      }
    }
  }

  refusals.push(...precedence(policies));

  const result: LoadResult = { ok: refusals.length === 0, refusals, warnings, policies };
  if (repo) result.repo = repo;
  return result;
}

/** Precedence (SPEC §4.2): two `starts` that can match one issue with the same specificity are a load error. */
function precedence(policies: readonly LoadedPolicy[]): Refusal[] {
  const out: Refusal[] = [];
  const live = policies.filter((p) => !p.base && !p.refused && p.graph?.starts);
  for (let i = 0; i < live.length; i++) {
    for (let j = i + 1; j < live.length; j++) {
      const a = live[i]!;
      const b = live[j]!;
      const [ta, pa] = Object.entries(a.graph!.starts!)[0]! as [string, Record<string, unknown>];
      const [tb, pb] = Object.entries(b.graph!.starts!)[0]! as [string, Record<string, unknown>];
      const s = STARTS[ta];
      if (ta !== tb || !s) continue;
      if (s.overlaps(pa, pb) && s.specificity(pa) === s.specificity(pb)) {
        out.push({
          code: "precedence",
          policy: a.name,
          file: a.source,
          message: `${a.name} and ${b.name} can start on the same ${ta} with the same specificity (${s.describe(pa)} vs ${s.describe(pb)})`,
        });
      }
    }
  }
  return out;
}

export function getPolicy(result: LoadResult, name: string): LoadedPolicy | undefined {
  return result.policies.find((p) => p.name === name);
}
