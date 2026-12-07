import { readBuiltins } from "../../src/config/read.ts";
import { loadPolicies, type LoadResult } from "../../src/loader/index.ts";

/** The goldens' repo.yaml (GOLDENS setup): scripted `coder`, `reviewer` and `writer`. */
export const REPO = `owner: you
checks: { tests: sh test.sh }
executors:
  coder: { harness: scripted }
  reviewer: { harness: scripted }
  writer: { harness: scripted }
`;

/** SPEC §4.3's example home policy: an approval for migrations and one rework round. */
export const HOME_STORY_MIGRATIONS = `policy: story
extends: story
goals:
  migration-approved: { approve: owner, on: code, if: paths(migrations/**) }
  ready:              { door: mark-ready, needs: [ready-approved, up-to-date, comments, migration-approved] }
limits: { rework: 1 }
`;

export interface LoadOpts {
  builtins?: boolean;
  /** Home policies by file name under `.flaiwheel/policies/`. */
  policies?: Record<string, string>;
  repo?: string;
}

/** Load with the built-ins (unless `builtins: false`) and the goldens' repo.yaml. */
export function load(o: LoadOpts = {}): LoadResult {
  return loadPolicies({
    builtins: o.builtins === false ? [] : readBuiltins(),
    policies: Object.entries(o.policies ?? {}).map(([f, text]) => ({ label: `.flaiwheel/policies/${f}`, text })),
    repo: { label: ".flaiwheel/repo.yaml", text: o.repo ?? REPO },
  });
}

export function codes(r: LoadResult): string[] {
  return r.refusals.map((x) => x.code);
}

export function goalNames(r: LoadResult, policy: string): string[] {
  return graphOf(r, policy).goals.map((g) => g.name);
}

export function graphOf(r: LoadResult, policy: string) {
  const p = r.policies.find((x) => x.name === policy);
  if (!p?.graph) throw new Error(`${policy} has no graph: ${r.refusals.map((x) => x.message).join("; ")}`);
  return p.graph;
}
