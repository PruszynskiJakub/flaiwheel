/** The thin file-reading wrapper around the pure loader: built-ins, `.flaiwheel/*`, the per-machine crew. */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { loadPolicies } from "../loader/load.ts";
import type { LoadInput, LoadResult, SourceText } from "../loader/types.ts";
import { repoPaths, userCrewPath } from "../util/fs.ts";

export const BUILTIN_DIR = join(import.meta.dir, "..", "policies", "builtin");
const BUILTIN_ORDER = ["pr-delivery", "story", "hotfix", "triage"];

function yamlFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".yaml") || f.endsWith(".yml"))
    .sort();
}

export function readBuiltins(): SourceText[] {
  const files = yamlFiles(BUILTIN_DIR);
  const rank = (f: string) => {
    const i = BUILTIN_ORDER.indexOf(f.replace(/\.ya?ml$/, ""));
    return i < 0 ? BUILTIN_ORDER.length : i;
  };
  return files
    .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
    .map((f) => ({ label: `built-in ${f.replace(/\.ya?ml$/, "")}`, text: readFileSync(join(BUILTIN_DIR, f), "utf8") }));
}

function maybe(path: string, label: string): SourceText | undefined {
  return existsSync(path) ? { label, text: readFileSync(path, "utf8") } : undefined;
}

/** Read everything the loader needs for a repo. A missing repo.yaml reads as empty (and is refused by the loader). */
export function readLoadInput(repoDir: string, env: Record<string, string | undefined> = process.env): LoadInput {
  const rp = repoPaths(repoDir);
  const input: LoadInput = {
    builtins: readBuiltins(),
    policies: yamlFiles(rp.policiesDir).map((f) => ({
      label: `.flaiwheel/policies/${f}`,
      text: readFileSync(join(rp.policiesDir, f), "utf8"),
    })),
    repo: maybe(rp.repoFile, ".flaiwheel/repo.yaml") ?? { label: ".flaiwheel/repo.yaml", text: "" },
  };
  const team = maybe(rp.teamFile, ".flaiwheel/team.yaml");
  if (team) input.team = team;
  const crew = maybe(rp.crewFile, ".flaiwheel/crew.yaml");
  if (crew) input.crew = crew;
  const over = maybe(userCrewPath(env), "~/.config/flaiwheel/crew.yaml");
  if (over) input.crewOverride = over;
  return input;
}

export function loadRepo(repoDir: string, env: Record<string, string | undefined> = process.env): LoadResult {
  return loadPolicies(readLoadInput(repoDir, env));
}
