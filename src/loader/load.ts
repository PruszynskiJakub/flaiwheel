/**
 * Files to flat goal graphs (SPEC §4.2): collect the built-ins and the home's policies (a home policy with a built-in's
 * name replaces it whole), refuse, order, and warn of one goal name meaning two things. Pure.
 */
import type { PolicyFile, RepoFile } from "../schema/index.ts";
import { FlatGraph, formatZodError } from "../schema/index.ts";
import { toFlatGraph } from "./flat.ts";
import { sortOf, sortText, type GoalSort } from "./redo-when.ts";
import { parsePolicy, parseRepo } from "./parse.ts";
import { workOf } from "./resolve.ts";
import type { LoadedPolicy, LoadInput, LoadResult, Refusal, Warning } from "./types.ts";
import { validateWork } from "./validate.ts";

interface PolicySource {
  file: PolicyFile;
  label: string;
  /** a home file's copy header names this built-in (SPEC §4.4) */
  copyOf?: string;
}

/** A copy's first line, as `policy copy` writes it (SPEC §4.4): `# from flaiwheel 1.0.0 built-in story sha256:4be0c3a91f2e`. */
export const COPY_HEADER_RE = /^# from flaiwheel (\S+) built-in ([a-z][a-z0-9-]*) sha256:([0-9a-f]{12})\s*$/;

/**
 * Step 1: the built-ins, then the home's policies. A home policy with a built-in's name takes the built-in's place
 * and replaces it whole; two home policies with one name are a load error.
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
    const copyOf = COPY_HEADER_RE.exec(src.text.split("\n", 1)[0] ?? "")?.[2];
    files.set(name, { file: pp.value, label: src.label, ...(copyOf !== undefined ? { copyOf } : {}) });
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
  for (const [name, src] of files) {
    const r: Refusal[] = [];
    const work = workOf(src.file, src.label, r);
    const loaded: LoadedPolicy = { name, source: src.label, refused: false, limitsText: work.limits };
    if (src.copyOf !== undefined) loaded.copyOf = src.copyOf;
    const v = validateWork(work, { checks, ...(repo ? { executors: repo.executors } : {}) });
    r.push(...v.refusals);
    warnings.push(...v.warnings);
    // a policy refused already gets no graph: a half-read goal would only add a schema error
    if (v.order && r.length === 0) {
      const graph = toFlatGraph(work, v.order);
      const check = FlatGraph.safeParse(graph);
      if (check.success) loaded.graph = check.data;
      else r.push({ code: "parse", policy: name, file: src.label, message: `${name}: the flat graph is invalid: ${formatZodError(check.error)}` });
    }
    loaded.refused = r.length > 0;
    refusals.push(...r);
    policies.push(loaded);
  }

  warnings.push(...sharedGoalNames(policies));

  const result: LoadResult = { ok: refusals.length === 0, refusals, warnings, policies };
  if (repo) result.repo = repo;
  return result;
}

/**
 * A swap carries evidence over by goal name: two policies whose goal of one name is of a different sort (another verb,
 * or another `make:` output) would carry over evidence that means something else.
 */
function sharedGoalNames(policies: readonly LoadedPolicy[]): Warning[] {
  const out: Warning[] = [];
  const seen = new Map<string, { policy: string; sort: GoalSort }>();
  for (const p of policies) {
    if (p.refused || !p.graph) continue;
    for (const g of p.graph.goals) {
      const sort = sortOf(g);
      const first = seen.get(g.name);
      if (!first) seen.set(g.name, { policy: p.name, sort });
      else if (first.sort !== sort) {
        out.push({
          code: "goal-differs",
          policy: p.name,
          goal: g.name,
          file: p.source,
          message: `goal ${g.name} is ${sortText(first.sort)} in ${first.policy} and ${sortText(sort)} in ${p.name}: a swap between them carries its evidence over by name`,
        });
      }
    }
  }
  return out;
}

export function getPolicy(result: LoadResult, name: string): LoadedPolicy | undefined {
  return result.policies.find((p) => p.name === name);
}
