/**
 * The thin file-reading wrapper around the pure loader (SPEC §3, §4.2): the built-in policies and the home's
 * `.flaiwheel/repo.yaml` and `.flaiwheel/policies/*.yaml`. Nothing else is read: no per-machine file.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { loadPolicies } from "../loader/load.ts";
import type { Labelled, LoadInput, LoadResult } from "../loader/types.ts";

export const BUILTIN_DIR = join(import.meta.dir, "..", "policies", "builtin");
/** The built-ins in the order the loader and `policy check` list them (SPEC §4.3). */
export const BUILTIN_ORDER = ["pr-delivery", "story", "hotfix", "triage"] as const;

function yamlFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".yaml") || f.endsWith(".yml"))
    .sort();
}

export function readBuiltins(): Labelled[] {
  return BUILTIN_ORDER.map((name) => ({ label: `built-in ${name}`, text: readFileSync(join(BUILTIN_DIR, `${name}.yaml`), "utf8") }));
}

/** Everything the loader needs for a home. A missing repo.yaml reads as empty (and is refused by the loader). */
export function readLoadInput(home: string): LoadInput {
  const dir = join(home, ".flaiwheel");
  const policiesDir = join(dir, "policies");
  const repoFile = join(dir, "repo.yaml");
  return {
    builtins: readBuiltins(),
    policies: yamlFiles(policiesDir).map((f) => ({ label: `.flaiwheel/policies/${f}`, text: readFileSync(join(policiesDir, f), "utf8") })),
    repo: { label: ".flaiwheel/repo.yaml", text: existsSync(repoFile) ? readFileSync(repoFile, "utf8") : "" },
  };
}

export function loadRepo(home: string): LoadResult {
  return loadPolicies(readLoadInput(home));
}
