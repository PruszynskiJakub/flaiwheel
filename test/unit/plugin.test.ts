/**
 * flaiwheel's Claude Code plugin (SPEC §10.5): `src/plugin/.claude-plugin/plugin.json` named `flaiwheel`, one folder
 * per skill under `src/plugin/skills/`, each `SKILL.md` a method only (frontmatter, a `Done when:` line, under 3 KB,
 * no `flaiwheel` command: those are the brief's), and the brief's list of plugin skills equal to the folders.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { PLUGIN_DIR } from "../../src/adapters/harness-claude.ts";
import { PLUGIN_SKILLS } from "../../src/runtime/brief.ts";

const skillsDir = join(PLUGIN_DIR, "skills");
const skills = readdirSync(skillsDir).filter((n) => statSync(join(skillsDir, n)).isDirectory());
const text = (name: string) => readFileSync(join(skillsDir, name, "SKILL.md"), "utf8");

/** A `flaiwheel` command in a skill: the commands and file protocol are the brief's, never the plugin's. */
const COMMAND = /\bflaiwheel (brief|status|why|check|ask|end|finding|resolve|handoff)\b/;

describe("the plugin", () => {
  test("plugin.json names it flaiwheel", () => {
    const manifest = JSON.parse(readFileSync(join(PLUGIN_DIR, ".claude-plugin", "plugin.json"), "utf8"));
    expect(manifest.name).toBe("flaiwheel");
    expect(typeof manifest.description).toBe("string");
  });

  test("the skills are SPEC §10.5's five, and the brief's PLUGIN_SKILLS are exactly the folders", () => {
    expect([...skills].sort()).toEqual(["flaiwheel-build", "flaiwheel-pr", "flaiwheel-review", "flaiwheel-spec", "review-security"]);
    expect([...PLUGIN_SKILLS].sort()).toEqual([...skills].sort());
  });

  test("the old skills folder is gone", () => {
    expect(existsSync(join(PLUGIN_DIR, "..", "skills"))).toBe(false);
  });

  for (const name of skills) {
    describe(name, () => {
      test("under 3 KB", () => {
        expect(Buffer.byteLength(text(name))).toBeLessThan(3072);
      });
      test("frontmatter with its name and a description, and a Done when: line", () => {
        const t = text(name);
        const front = /^---\nname: (.+)\ndescription: (.+)\n---\n/.exec(t);
        expect(front?.[1]).toBe(name);
        expect(front?.[2]?.length ?? 0).toBeGreaterThan(20);
        expect(t).toMatch(/^Done when: .+/m);
      });
      test("no flaiwheel command", () => {
        expect(text(name)).not.toMatch(COMMAND);
        expect(text(name)).not.toContain("$FLAIWHEEL_");
      });
    });
  }

  test("the command scan would catch one", () => {
    expect("then `flaiwheel end ok`").toMatch(COMMAND);
    expect("flaiwheel resolve F1").toMatch(COMMAND);
  });
});
