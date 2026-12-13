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
export const BUILTIN_ORDER = ["story", "hotfix", "triage"] as const;

/** Whether a name is a built-in policy's. */
export function isBuiltin(name: string): name is (typeof BUILTIN_ORDER)[number] {
  return (BUILTIN_ORDER as readonly string[]).includes(name);
}

/** A built-in's file, as bytes: what `policy copy` writes and its header hashes. */
export function readBuiltin(name: (typeof BUILTIN_ORDER)[number]): Buffer {
  return readFileSync(join(BUILTIN_DIR, `${name}.yaml`));
}

/** The home's policies folder. */
export function policiesDir(home: string): string {
  return join(home, ".flaiwheel", "policies");
}

function yamlFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".yaml") || f.endsWith(".yml"))
    .sort();
}

export function readBuiltins(): Labelled[] {
  return BUILTIN_ORDER.map((name) => ({ label: `built-in ${name}`, text: readBuiltin(name).toString("utf8") }));
}

/** Everything the loader needs for a home. A missing repo.yaml reads as empty (and is refused by the loader). */
export function readLoadInput(home: string): LoadInput {
  return { builtins: readBuiltins(), policies: readHomePolicies(home), repo: readRepoFile(home) };
}

/** The home's `.flaiwheel/policies/*.yaml`, sorted by file name. */
export function readHomePolicies(home: string): Labelled[] {
  const dir = policiesDir(home);
  return yamlFiles(dir).map((f) => ({ label: `.flaiwheel/policies/${f}`, text: readFileSync(join(dir, f), "utf8") }));
}

function readRepoFile(home: string): Labelled {
  const repoFile = join(home, ".flaiwheel", "repo.yaml");
  return {
    label: ".flaiwheel/repo.yaml",
    text: existsSync(repoFile) ? readFileSync(repoFile, "utf8") : "",
  };
}

export function loadRepo(home: string): LoadResult {
  return loadPolicies(readLoadInput(home));
}
