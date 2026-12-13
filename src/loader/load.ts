/**
 * Files to flat goal graphs (SPEC §4.2): collect the built-ins and the home's policies (a home policy with a built-in's
 * name replaces it whole), refuse, order, and check precedence between `starts`. Pure.
 */
import type { PolicyFile, RepoFile } from "../schema/index.ts";
import { FlatGraph, formatZodError } from "../schema/index.ts";
import { STARTS } from "../vocab/starts/index.ts";
import { toFlatGraph } from "./flat.ts";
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

/** The built-in names a label set carries: `built-in story` → `story`. */
function builtinNames(input: LoadInput): string[] {
  return input.builtins.map((b) => b.label.replace(/^built-in /, ""));
}

/**
 * Step 1: the built-ins, then the home's policies. A home policy with a built-in's name takes the built-in's place
 * and replaces it whole; two home policies with one name are a load error.
 */
function collect(input: LoadInput, refusals: Refusal[]): Map<string, PolicySource> {
  const files = new Map<string, PolicySource>();
  const names = builtinNames(input);
  for (const src of input.builtins) {
    const pp = parsePolicy(src, names);
    if (!pp.ok) {
      refusals.push(...pp.refusals);
      continue;
    }
    files.set(pp.value.policy, { file: pp.value, label: src.label });
  }
  const home = new Map<string, string>();
  for (const src of input.policies ?? []) {
    const pp = parsePolicy(src, names);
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

  refusals.push(...precedence(policies));

  const result: LoadResult = { ok: refusals.length === 0, refusals, warnings, policies };
  if (repo) result.repo = repo;
  return result;
}

/** Precedence (SPEC §4.2): two `starts` that can match one issue with the same specificity are a load error. */
function precedence(policies: readonly LoadedPolicy[]): Refusal[] {
  const out: Refusal[] = [];
  const live = policies.filter((p) => !p.refused && p.graph);
  for (let i = 0; i < live.length; i++) {
    for (let j = i + 1; j < live.length; j++) {
      const a = live[i]!;
      const b = live[j]!;
      const [ta, pa] = Object.entries(a.graph!.starts)[0]! as [string, Record<string, unknown>];
      const [tb, pb] = Object.entries(b.graph!.starts)[0]! as [string, Record<string, unknown>];
      const s = STARTS[ta];
      if (ta !== tb || !s) continue;
      if (s.overlaps(pa, pb) && s.specificity(pa) === s.specificity(pb)) {
        out.push({
          code: "precedence",
          policy: a.name,
          file: a.source,
          message: `${a.name} and ${b.name} can start on the same ${ta} with the same specificity (${s.describe(pa)} vs ${s.describe(pb)}): ${s.overlapExample(pa, pb)} matches both; change one's starts`,
        });
      }
    }
  }
  return out;
}

export function getPolicy(result: LoadResult, name: string): LoadedPolicy | undefined {
  return result.policies.find((p) => p.name === name);
}
