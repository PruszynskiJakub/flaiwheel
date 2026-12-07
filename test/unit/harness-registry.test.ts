/**
 * The harness registry (src/adapters/harness.ts traits, src/adapters/registry.ts factories): each line declares
 * whether the harness runs detached, and the runtime asks the registry for that instead of comparing harness names.
 */
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { HARNESS_NAMES, HARNESS_TRAITS, harnessTraits, isDetached } from "../../src/adapters/harness.ts";
import { agentsPath, HARNESS_FACTORIES, HARNESS_REGISTRY, harnessEntry } from "../../src/adapters/registry.ts";

const HARNESSES = HARNESS_NAMES;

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
  test("the harness names are the registry's, in the same order", () => {
    expect<string[]>([...HARNESSES]).toEqual(HARNESS_REGISTRY.map((e) => e.name));
    expect<string[]>([...HARNESSES]).toEqual(["scripted", "claude"]);
    expect(Object.keys(HARNESS_FACTORIES).sort()).toEqual([...HARNESSES].sort());
  });

  test("each line declares whether it runs detached: claude detached, scripted in the tick", () => {
    expect(harnessTraits("claude")).toEqual({ name: "claude", detached: true });
    expect(harnessTraits("scripted")).toEqual({ name: "scripted", detached: false });
    for (const t of HARNESS_TRAITS) expect(typeof t.detached).toBe("boolean");
  });

  test("a name no line has (or none) runs inside the tick", () => {
    expect(harnessTraits("codex")).toBeUndefined();
    expect(harnessEntry("codex")).toBeUndefined();
    expect(isDetached("codex")).toBe(false);
    expect(isDetached(undefined)).toBe(false);
    expect(isDetached("claude")).toBe(true);
    expect(isDetached("scripted")).toBe(false);
  });

  test("each line builds its harness, available; FLAIWHEEL_AGENTS and the default agents path", () => {
    // claude may not be installed (CI): name a binary that exists, so `available()` doesn't depend on the machine.
    const site = { repo: "/nowhere/repo", env: { FLAIWHEEL_CLAUDE: process.execPath } };
    for (const e of HARNESS_REGISTRY) {
      const h = e.build(site, "sonnet");
      expect(h.name).toBe(e.name);
      expect(h.available()).toBe(true);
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
