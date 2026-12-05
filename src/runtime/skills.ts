/**
 * Skills on disk (SPEC §10.6): where a skill comes from (`.flaiwheel/skills/<name>/` in the repo's checkout, else the
 * built-in in src/skills), and installing a run's skills into its folder at `.claude/skills/<name>/`.
 *
 * Each installed folder holds a `.gitignore` of `*` whose first line is flaiwheel's marker, so nothing installed is
 * ever committed (the `.gitignore` ignores itself too). Each launch rewrites flaiwheel's folders whole and prunes a
 * marked folder whose skill the run no longer names. A folder without the marker is the repo's own: left alone, and
 * flaiwheel's skill of that name is not installed over it.
 */
import { cpSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BUILTIN_SKILLS_DIR } from "../config/read.ts";
import { ensureDir } from "../util/fs.ts";
import { sha256 } from "../util/hash.ts";

export const SKILL_MARKER = "# flaiwheel: an installed skill, rewritten at every launch; never commit it";

export interface SkillSource {
  name: string;
  from: "built-in" | "repo";
  /** The folder copied into the run's folder. */
  dir: string;
  /** Its SKILL.md text. */
  text: string;
  /** sha256 of its SKILL.md. */
  hash: string;
}

/** The skill of each name: the repo's `.flaiwheel/skills/<name>/`, else the built-in. Throws on a name in neither. */
export function resolveSkills(repo: string, names: readonly string[]): SkillSource[] {
  return names.map((name) => {
    const own = join(repo, ".flaiwheel", "skills", name);
    const builtin = join(BUILTIN_SKILLS_DIR, name);
    const [dir, from] = existsSync(join(own, "SKILL.md")) ? [own, "repo" as const] : [builtin, "built-in" as const];
    const file = join(dir, "SKILL.md");
    if (!/^[a-z][a-z0-9-]*$/.test(name) || !existsSync(file)) throw new Error(`unknown skill ${name}`);
    const bytes = readFileSync(file);
    return { name, from, dir, text: bytes.toString("utf8"), hash: sha256(bytes) };
  });
}

/** A SKILL.md without its frontmatter, trimmed. */
export function skillBody(text: string): string {
  const m = /^---\n[\s\S]*?\n---\n?/.exec(text);
  return (m ? text.slice(m[0].length) : text).trim();
}

/** Whether an installed folder is flaiwheel's: its `.gitignore`'s first line is the marker. */
export function isMarked(dir: string): boolean {
  try {
    return readFileSync(join(dir, ".gitignore"), "utf8").split("\n")[0] === SKILL_MARKER;
  } catch {
    return false;
  }
}

/** The folder a skill is installed in under a run's folder. */
export function installedSkillDir(folder: string, name: string): string {
  return join(folder, ".claude", "skills", name);
}

/** Install `skills` into `folder/.claude/skills/`, rewrite flaiwheel's folders, prune the marked ones not named. */
export function installSkills(folder: string, skills: readonly SkillSource[]): { installed: string[]; repoOwned: string[]; pruned: string[] } {
  const root = join(folder, ".claude", "skills");
  const installed: string[] = [];
  const repoOwned: string[] = [];
  const pruned: string[] = [];
  const named = new Set(skills.map((s) => s.name));
  if (existsSync(root)) {
    for (const d of readdirSync(root).sort()) {
      if (!named.has(d) && isMarked(join(root, d))) {
        rmSync(join(root, d), { recursive: true, force: true });
        pruned.push(d);
      }
    }
  }
  for (const s of skills) {
    const dir = join(root, s.name);
    if (existsSync(dir) && !isMarked(dir)) {
      repoOwned.push(s.name);
      continue;
    }
    rmSync(dir, { recursive: true, force: true });
    ensureDir(root);
    cpSync(s.dir, dir, { recursive: true });
    writeFileSync(join(dir, ".gitignore"), `${SKILL_MARKER}\n*\n`);
    installed.push(s.name);
  }
  return { installed, repoOwned, pruned };
}
