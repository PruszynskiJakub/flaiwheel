/**
 * The harness registry (src/adapters/harness.ts traits, src/adapters/registry.ts builders): crew.yaml accepts exactly
 * the harnesses it has a line for, each line declares whether the harness runs detached and its skill mode, and the
 * runtime asks the registry for those properties instead of comparing harness names.
 */
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { HARNESS_TRAITS, harnessTraits, isDetached, skillModeOf } from "../../src/adapters/harness.ts";
import { agentsPath, HARNESS_BUILDERS, HARNESS_REGISTRY, harnessEntry } from "../../src/adapters/registry.ts";
import { CrewFile, HARNESSES } from "../../src/schema/index.ts";

const SRC = resolve(import.meta.dir, "..", "..", "src");
const ADAPTERS = join(SRC, "adapters");

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : p.endsWith(".ts") ? [p] : [];
  });
}

/** Comparisons of a value with a harness name literal (`=== "claude"`, `"scripted" !==`, `case "claude":`). */
export function harnessCompares(code: string, names: readonly string[]): string[] {
  const alt = names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  const lit = `(?:"(?:${alt})"|'(?:${alt})'|\`(?:${alt})\`)`;
  const re = new RegExp(`(?:[!=]==?\\s*${lit})|(?:${lit}\\s*[!=]==?)|(?:\\bcase\\s+${lit}\\s*:)`, "g");
  return [...code.matchAll(re)].map((m) => m[0]);
}

describe("harness registry", () => {
  test("the schema's harnesses are the registry's names, in the same order", () => {
    expect<string[]>([...HARNESSES]).toEqual(HARNESS_TRAITS.map((t) => t.name));
    expect<string[]>([...HARNESSES]).toEqual(HARNESS_REGISTRY.map((e) => e.name));
    expect<string[]>([...HARNESSES]).toEqual(["scripted", "claude"]);
    expect(Object.keys(HARNESS_BUILDERS).sort()).toEqual([...HARNESSES].sort());
  });

  test("crew.yaml refuses a harness the registry has no line for", () => {
    for (const harness of HARNESSES) expect(CrewFile.safeParse({ staff: { judge: { harness } } }).success).toBe(true);
    expect(CrewFile.safeParse({ staff: { judge: { harness: "codex" } } }).success).toBe(false);
  });

  test("each line declares whether it runs detached and its skill mode: claude detached with plugin, scripted in the tick with named", () => {
    expect(harnessTraits("claude")).toEqual({ name: "claude", detached: true, skills: "plugin" });
    expect(harnessTraits("scripted")).toEqual({ name: "scripted", detached: false, skills: "named" });
    for (const t of HARNESS_TRAITS) {
      expect(typeof t.detached).toBe("boolean");
      expect(["plugin", "named"]).toContain(t.skills);
    }
  });

  test("a name no line has (or none) runs inside the tick and loads no skills, as before the registry", () => {
    expect(harnessTraits("codex")).toBeUndefined();
    expect(harnessEntry("codex")).toBeUndefined();
    expect(isDetached("codex")).toBe(false);
    expect(isDetached(undefined)).toBe(false);
    expect(skillModeOf("codex")).toBe("named");
    expect(isDetached("claude")).toBe(true);
    expect(isDetached("scripted")).toBe(false);
  });

  test("each line builds its harness: same name, its skill mode; FLAIWHEEL_AGENTS and the default agents path", () => {
    const site = { repo: "/nowhere/repo", env: {} };
    for (const e of HARNESS_REGISTRY) {
      const h = e.build(site, "sonnet");
      expect(h.name).toBe(e.name);
      expect(h.skills({ capability: "builder" })).toBe(e.skills);
    }
    expect(agentsPath(site)).toBe("/nowhere/repo/.flaiwheel/agents.json");
    expect(agentsPath({ ...site, env: { FLAIWHEEL_AGENTS: "/x/agents.json" } })).toBe("/x/agents.json");
    const scripted = harnessEntry("scripted")!.build({ ...site, env: { FLAIWHEEL_AGENTS: "/x/agents.json" } });
    expect((scripted as unknown as { agentsPath: string }).agentsPath).toBe("/x/agents.json");
  });

  test("nothing outside src/adapters compares a harness name literal", () => {
    const hits: string[] = [];
    for (const f of walk(SRC)) {
      if (f.startsWith(`${ADAPTERS}/`)) continue;
      for (const m of harnessCompares(readFileSync(f, "utf8"), HARNESSES)) hits.push(`${relative(SRC, f)}: ${m}`);
    }
    expect(hits).toEqual([]);
  });

  test("the scanner catches a comparison either way round and a case label, not a mere mention", () => {
    expect(harnessCompares('if (x.harness !== "claude") return;', HARNESSES)).toHaveLength(1);
    expect(harnessCompares("if ('scripted' == name) return;", HARNESSES)).toHaveLength(1);
    expect(harnessCompares('switch (n) { case "claude": break; }', HARNESSES)).toHaveLength(1);
    expect(harnessCompares('const bin = env.X || "claude"; const h = { harness: "scripted" };', HARNESSES)).toEqual([]);
  });
});
