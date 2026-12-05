/** The thin file-reading wrapper around the pure loader: built-ins, `.flaiwheel/*`, the per-machine crew. */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { loadPolicies } from "../loader/load.ts";
import type { LoadInput, LoadResult, SkillInfo, SourceText } from "../loader/types.ts";
import { BUILTIN_SKILLS } from "../vocab/capabilities/params.ts";
import { repoPaths, userCrewPath } from "../util/fs.ts";

export const BUILTIN_DIR = join(import.meta.dir, "..", "policies", "builtin");
const BUILTIN_ORDER = ["pr-delivery", "story", "hotfix", "triage", "epic", "slice"];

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

/** The built-in skills' folder (SPEC §14): one folder per skill, data, not code. */
export const BUILTIN_SKILLS_DIR = join(import.meta.dir, "..", "skills");

/** `.flaiwheel/skills/<name>/` folders holding a SKILL.md: the repo's skills and overrides (SPEC §10.6). */
export function repoSkillNames(repoDir: string): string[] {
  const dir = join(repoDir, ".flaiwheel", "skills");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((n) => /^[a-z][a-z0-9-]*$/.test(n) && existsSync(join(dir, n, "SKILL.md")))
    .sort();
}

/** Every skill a goal may name, with its SKILL.md size: a repo folder overrides the built-in of its name. */
export function readSkillInfos(repoDir: string): SkillInfo[] {
  const repo = new Set(repoSkillNames(repoDir));
  const out: SkillInfo[] = [];
  for (const name of BUILTIN_SKILLS) {
    if (repo.has(name)) continue;
    out.push({ name, from: "built-in", bytes: statSync(join(BUILTIN_SKILLS_DIR, name, "SKILL.md")).size });
  }
  for (const name of repo) out.push({ name, from: "repo", bytes: statSync(join(repoDir, ".flaiwheel", "skills", name, "SKILL.md")).size });
  return out.sort((a, b) => a.name.localeCompare(b.name));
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
    skills: readSkillInfos(repoDir),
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
