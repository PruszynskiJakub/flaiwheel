/**
 * A run's skills on disk (SPEC §10.6; NOTES, Rulings 2026-12-05, D10): where each comes from (a `.flaiwheel/skills`
 * override, else the built-in), the run's plugin folder (`flaiwheel`, one `skills/<name>/` each, read-only, rewritten
 * whole at a launch tried again), and the marked `.claude/skills/<name>/` an earlier version installed, removed.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PLUGIN_NAME, pruneInstalled, resolveSkills, SKILL_MARKER, skillBody, skillRef, writePlugin } from "../../src/runtime/skills.ts";
import { sha256 } from "../../src/util/hash.ts";
import { makeTmp } from "../helpers/tmp.ts";

let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
});

function tmp(): string {
  const t = makeTmp("flaiwheel-skills-");
  cleanup = t.cleanup;
  return t.dir;
}

function writeSkill(dir: string, name: string, body: string, extra: Record<string, string> = {}): void {
  mkdirSync(join(dir, name), { recursive: true });
  writeFileSync(join(dir, name, "SKILL.md"), `---\nname: ${name}\ndescription: test\n---\n\n${body}\n`);
  for (const [f, c] of Object.entries(extra)) writeFileSync(join(dir, name, f), c);
}

describe("resolving skills", () => {
  test("a built-in comes from src/skills; a .flaiwheel/skills folder overrides it; the hash is SKILL.md's sha256", () => {
    const repo = tmp();
    const [b] = resolveSkills(repo, ["flaiwheel-build"]);
    expect(b!.from).toBe("built-in");
    expect(b!.hash).toBe(sha256(readFileSync(join(b!.dir, "SKILL.md"))));
    writeSkill(join(repo, ".flaiwheel", "skills"), "flaiwheel-build", "Our way.");
    const [o] = resolveSkills(repo, ["flaiwheel-build"]);
    expect(o!.from).toBe("repo");
    expect(o!.dir).toBe(join(repo, ".flaiwheel", "skills", "flaiwheel-build"));
    expect(skillBody(o!.text)).toBe("Our way.");
  });
  test("an unknown skill throws", () => {
    expect(() => resolveSkills(tmp(), ["nope"])).toThrow("unknown skill nope");
  });
});

describe("the run's plugin folder (SPEC §10.6, D10)", () => {
  const src = (root: string, n: string) => ({ name: n, from: "repo" as const, dir: join(root, "src", n), text: "", hash: "" });

  test("plugin.json names the plugin flaiwheel; one skills/<name>/ per skill with its sibling files; every file read-only", () => {
    const root = tmp();
    const plugin = join(root, "runs", "issue-1-r1", "plugin");
    writeSkill(join(root, "src"), "s1", "One.", { "CHECKLIST.md": "- a\n" });
    writeSkill(join(root, "src"), "s2", "Two.");
    writePlugin(plugin, [src(root, "s1"), src(root, "s2")]);
    const manifest = JSON.parse(readFileSync(join(plugin, ".claude-plugin", "plugin.json"), "utf8"));
    expect(manifest.name).toBe("flaiwheel");
    expect(PLUGIN_NAME).toBe("flaiwheel");
    expect(readdirSync(join(plugin, "skills")).sort()).toEqual(["s1", "s2"]);
    expect(readFileSync(join(plugin, "skills", "s1", "CHECKLIST.md"), "utf8")).toBe("- a\n");
    for (const f of [join(".claude-plugin", "plugin.json"), join("skills", "s1", "SKILL.md"), join("skills", "s1", "CHECKLIST.md"), join("skills", "s2", "SKILL.md")]) {
      expect(statSync(join(plugin, f)).mode & 0o222).toBe(0);
    }
  });
  test("written again at a launch tried again: the folder is rewritten whole, a skill no longer named is gone", () => {
    const root = tmp();
    const plugin = join(root, "plugin");
    writeSkill(join(root, "src"), "s1", "One.");
    writeSkill(join(root, "src"), "s2", "Two.");
    writePlugin(plugin, [src(root, "s1"), src(root, "s2")]);
    writeSkill(join(root, "src"), "s1", "One, again.");
    writePlugin(plugin, [src(root, "s1")]);
    expect(readdirSync(join(plugin, "skills"))).toEqual(["s1"]);
    expect(readFileSync(join(plugin, "skills", "s1", "SKILL.md"), "utf8")).toContain("One, again.");
  });
  test("a symlink in a skill folder is not copied: one that dangles breaks nothing, one outside stays writable", () => {
    const root = tmp();
    const plugin = join(root, "plugin");
    const outside = join(root, "outside");
    mkdirSync(outside);
    writeFileSync(join(outside, "keep.txt"), "x");
    writeSkill(join(root, "src"), "s1", "One.");
    symlinkSync(outside, join(root, "src", "s1", "out"));
    symlinkSync("../nowhere", join(root, "src", "s1", "dangling"));
    writePlugin(plugin, [src(root, "s1")]);
    expect(readdirSync(join(plugin, "skills", "s1")).sort()).toEqual(["SKILL.md"]);
    expect(statSync(join(outside, "keep.txt")).mode & 0o200).toBe(0o200);
    expect(statSync(outside).mode & 0o200).toBe(0o200);
  });
  test("a SKILL.md that is a symlink is refused, not silently left out", () => {
    const root = tmp();
    writeSkill(join(root, "real"), "s1", "One.");
    mkdirSync(join(root, "src", "s1"), { recursive: true });
    symlinkSync(join(root, "real", "s1", "SKILL.md"), join(root, "src", "s1", "SKILL.md"));
    expect(() => writePlugin(join(root, "plugin"), [src(root, "s1")])).toThrow("symlink");
  });
  test("skillRef: the name the brief gives, namespaced by the plugin", () => {
    expect(skillRef("flaiwheel-review")).toBe("flaiwheel:flaiwheel-review");
  });
});

describe("folders an earlier version installed into (SPEC §10.6)", () => {
  test("a marked .claude/skills/<name>/ is removed (and the folders it leaves empty); a repo's own is left alone", () => {
    const root = tmp();
    const run = join(root, "worktree");
    writeSkill(join(run, ".claude", "skills"), "flaiwheel-build", "flaiwheel's old copy.");
    writeFileSync(join(run, ".claude", "skills", "flaiwheel-build", ".gitignore"), `${SKILL_MARKER}\n*\n`);
    writeSkill(join(run, ".claude", "skills"), "theirs", "The repo's.");
    expect(pruneInstalled(run)).toEqual(["flaiwheel-build"]);
    expect(existsSync(join(run, ".claude", "skills", "flaiwheel-build"))).toBe(false);
    expect(existsSync(join(run, ".claude", "skills", "theirs", "SKILL.md"))).toBe(true);
    const only = join(root, "subject");
    writeSkill(join(only, ".claude", "skills"), "flaiwheel-spec", "old");
    writeFileSync(join(only, ".claude", "skills", "flaiwheel-spec", ".gitignore"), `${SKILL_MARKER}\n*\n`);
    expect(pruneInstalled(only)).toEqual(["flaiwheel-spec"]);
    expect(existsSync(join(only, ".claude"))).toBe(false);
    expect(pruneInstalled(join(root, "nothing-here"))).toEqual([]);
  });
});
