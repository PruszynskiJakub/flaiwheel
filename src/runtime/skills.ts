/**
 * Skills on disk (SPEC §10.6; NOTES, Rulings 2026-12-05, D10): where a skill comes from (`.flaiwheel/skills/<name>/`
 * in the repo's checkout, else the built-in in src/skills), and the run's plugin folder `runs/<run>/plugin/`: the
 * Claude Code plugin `flaiwheel` with one `skills/<name>/` per skill the run needs, so the brief names each
 * `flaiwheel:<name>` and the Skill tool loads it. It is outside the repo and every snapshot, so nothing of it is ever
 * committed or reviewed; its files are read-only; a launch tried again rewrites it whole.
 *
 * An earlier version installed skills into `.claude/skills/<name>/` of the run's folder, each with a `.gitignore`
 * whose first line is flaiwheel's marker. `pruneInstalled` removes those; a folder without the marker is the repo's
 * own and is left alone.
 */
import { chmodSync, cpSync, existsSync, lstatSync, readdirSync, readFileSync, realpathSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BUILTIN_SKILLS_DIR } from "../config/read.ts";
import { ensureDir } from "../util/fs.ts";
import { sha256 } from "../util/hash.ts";

/** The first line of the `.gitignore` an earlier version wrote into each skill it installed. */
export const SKILL_MARKER = "# flaiwheel: an installed skill, rewritten at every launch; never commit it";

export interface SkillSource {
  name: string;
  from: "built-in" | "repo";
  /** The folder copied into the run's plugin. */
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

/** The plugin's name: the brief's skill names are `flaiwheel:<name>` (SPEC §10.6). */
export const PLUGIN_NAME = "flaiwheel";

/** The name the brief gives a skill: namespaced by the plugin, so no same-named skill of the repo or the user wins. */
export function skillRef(name: string): string {
  return `${PLUGIN_NAME}:${name}`;
}

function readOnlyFiles(dir: string): void {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    const st = lstatSync(p); // never follows a link: nothing outside the plugin is made read-only
    if (st.isSymbolicLink()) continue;
    if (st.isDirectory()) readOnlyFiles(p);
    else chmodSync(p, st.mode & ~0o222);
  }
}

/** Write the run's plugin folder whole: `.claude-plugin/plugin.json` and `skills/<name>/` per skill, files read-only. */
export function writePlugin(dir: string, skills: readonly SkillSource[]): void {
  rmSync(dir, { recursive: true, force: true }); // its folders stay writable, so its read-only files go too
  ensureDir(join(dir, ".claude-plugin"));
  const manifest = { name: PLUGIN_NAME, version: "1.0.0", description: "The skills of one flaiwheel run, by name: flaiwheel:<skill>." };
  writeFileSync(join(dir, ".claude-plugin", "plugin.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  // a symlink in a skill folder is not copied (SPEC §10.6): it could dangle from here or point outside the folder
  for (const s of skills) {
    const to = join(dir, "skills", s.name);
    const from = realpathSync(s.dir);
    cpSync(from, to, { recursive: true, filter: (src) => src === from || !lstatSync(src).isSymbolicLink() });
    if (!existsSync(join(to, "SKILL.md"))) throw new Error(`skill ${s.name}: its SKILL.md is a symlink, which is not copied`);
  }
  ensureDir(join(dir, "skills"));
  readOnlyFiles(dir);
}

/** Whether an installed folder is flaiwheel's: its `.gitignore`'s first line is the marker. */
export function isMarked(dir: string): boolean {
  try {
    return readFileSync(join(dir, ".gitignore"), "utf8").split("\n")[0] === SKILL_MARKER;
  } catch {
    return false;
  }
}

function removeIfEmpty(dir: string): void {
  if (existsSync(dir) && readdirSync(dir).length === 0) rmdirSync(dir);
}

/**
 * Remove the marked `.claude/skills/<name>/` folders an earlier version installed into `folder`, and `.claude/skills`
 * and `.claude` when that leaves them empty. Returns the names removed. A folder without the marker is the repo's.
 */
export function pruneInstalled(folder: string): string[] {
  const root = join(folder, ".claude", "skills");
  if (!existsSync(root)) return [];
  const pruned: string[] = [];
  for (const d of readdirSync(root).sort()) {
    if (!isMarked(join(root, d))) continue;
    rmSync(join(root, d), { recursive: true, force: true });
    pruned.push(d);
  }
  if (pruned.length > 0) {
    removeIfEmpty(root);
    removeIfEmpty(join(folder, ".claude"));
  }
  return pruned;
}
