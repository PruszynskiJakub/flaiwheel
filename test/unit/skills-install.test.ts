/**
 * Installing a run's skills into its folder (SPEC §10.6; NOTES, Rulings 2026-12-05, D1): `.claude/skills/<name>/`
 * with a `.gitignore` of `*` whose first line is flaiwheel's marker, rewritten each launch, pruned when no longer
 * named; a repo's unmarked folder left alone; a `.flaiwheel/skills` override copied instead of the built-in.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { installSkills, resolveSkills, SKILL_MARKER, skillBody } from "../../src/runtime/skills.ts";
import { sha256 } from "../../src/util/hash.ts";
import { git } from "../../src/util/git.ts";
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

describe("installing skills", () => {
  test("files and the marked .gitignore of *; nothing shows in git status", () => {
    const root = tmp();
    const repo = join(root, "repo");
    mkdirSync(repo);
    git(["init", "-q"], { cwd: repo });
    writeSkill(join(root, "src"), "s1", "One.", { "CHECKLIST.md": "- a\n" });
    const r = installSkills(repo, [{ name: "s1", from: "repo", dir: join(root, "src", "s1"), text: "", hash: "" }]);
    expect(r).toEqual({ installed: ["s1"], repoOwned: [], pruned: [] });
    const dir = join(repo, ".claude", "skills", "s1");
    expect(readFileSync(join(dir, "CHECKLIST.md"), "utf8")).toBe("- a\n");
    const ignore = readFileSync(join(dir, ".gitignore"), "utf8").split("\n");
    expect(ignore[0]).toBe(SKILL_MARKER);
    expect(ignore).toContain("*");
    expect(git(["status", "--porcelain", "--untracked-files=all"], { cwd: repo })).toBe("");
  });
  test("each launch rewrites flaiwheel's folders (a dropped file goes) and prunes a marked folder no longer named", () => {
    const root = tmp();
    const run = join(root, "run");
    writeSkill(join(root, "src"), "s1", "One.", { "OLD.md": "old\n" });
    writeSkill(join(root, "src"), "s2", "Two.");
    const s = (n: string) => ({ name: n, from: "repo" as const, dir: join(root, "src", n), text: "", hash: "" });
    installSkills(run, [s("s1"), s("s2")]);
    writeFileSync(join(run, ".claude", "skills", "s1", "SKILL.md"), "edited by the agent\n");
    writeSkill(join(root, "src"), "s1", "One, again.");
    require("node:fs").rmSync(join(root, "src", "s1", "OLD.md"));
    const r = installSkills(run, [s("s1")]);
    expect(r.pruned).toEqual(["s2"]);
    expect(existsSync(join(run, ".claude", "skills", "s2"))).toBe(false);
    expect(existsSync(join(run, ".claude", "skills", "s1", "OLD.md"))).toBe(false);
    expect(readFileSync(join(run, ".claude", "skills", "s1", "SKILL.md"), "utf8")).toContain("One, again.");
  });
  test("a repo's own .claude/skills/<name> without the marker is left alone, and not installed over", () => {
    const root = tmp();
    const run = join(root, "run");
    writeSkill(join(run, ".claude", "skills"), "s1", "The repo's.");
    writeSkill(join(run, ".claude", "skills"), "theirs", "Also the repo's.");
    writeSkill(join(root, "src"), "s1", "flaiwheel's.");
    const r = installSkills(run, [{ name: "s1", from: "built-in", dir: join(root, "src", "s1"), text: "", hash: "" }]);
    expect(r).toEqual({ installed: [], repoOwned: ["s1"], pruned: [] });
    expect(readFileSync(join(run, ".claude", "skills", "s1", "SKILL.md"), "utf8")).toContain("The repo's.");
    expect(existsSync(join(run, ".claude", "skills", "theirs", "SKILL.md"))).toBe(true);
  });
});
