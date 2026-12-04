import { readBuiltins } from "../../src/config/read.ts";
import { loadPolicies, type LoadResult } from "../../src/loader/index.ts";

export const REPO = "owner: you\nchecks: { tests: sh test.sh }\n";
export const CREW = `staff:
  writer:  { harness: scripted }
  builder: { harness: scripted }
  judge:   { harness: scripted }
  decider: { harness: scripted }
`;
export const MIGRATIONS = `overlays:
  - if: paths(migrations/**)
    goals:
      migration-approved: { approve: owner, on: code }
      ready: { needs: [migration-approved] }
`;

export interface LoadOpts {
  builtins?: boolean;
  policies?: Record<string, string>;
  team?: string;
  crew?: string | null;
  repo?: string;
  crewOverride?: string;
}

/** Load with the built-ins (unless `builtins: false`), the goldens' repo.yaml and an all-scripted crew. */
export function load(o: LoadOpts = {}): LoadResult {
  return loadPolicies({
    builtins: o.builtins === false ? [] : readBuiltins(),
    policies: Object.entries(o.policies ?? {}).map(([f, text]) => ({ label: `.flaiwheel/policies/${f}`, text })),
    repo: { label: ".flaiwheel/repo.yaml", text: o.repo ?? REPO },
    ...(o.crew === null ? {} : { crew: { label: ".flaiwheel/crew.yaml", text: o.crew ?? CREW } }),
    ...(o.team !== undefined ? { team: { label: ".flaiwheel/team.yaml", text: o.team } } : {}),
    ...(o.crewOverride !== undefined ? { crewOverride: { label: "~/.config/flaiwheel/crew.yaml", text: o.crewOverride } } : {}),
  });
}

export function codes(r: LoadResult): string[] {
  return r.refusals.map((x) => x.code);
}

export function goalNames(r: LoadResult, policy: string): string[] {
  const p = r.policies.find((x) => x.name === policy);
  if (!p?.graph) throw new Error(`${policy} has no graph: ${r.refusals.map((x) => x.message).join("; ")}`);
  return p.graph.goals.map((g) => g.name);
}

export function graphOf(r: LoadResult, policy: string) {
  const p = r.policies.find((x) => x.name === policy);
  if (!p?.graph) throw new Error(`${policy} has no graph: ${r.refusals.map((x) => x.message).join("; ")}`);
  return p.graph;
}
