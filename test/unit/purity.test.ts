/**
 * src/kernel, src/loader and the pure halves of src/vocab do no IO (SPEC §14).
 * A vocab file is pure unless its name ends in `.io.ts`. Every file reachable from a pure file
 * through relative imports must be pure too; the only package allowed is zod.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const SRC = resolve(import.meta.dir, "..", "..", "src");
const ROOTS = ["kernel", "loader", "vocab"];
const ALLOWED_PACKAGES = new Set(["zod"]);
const FORBIDDEN_CODE: [RegExp, string][] = [
  [/\bprocess\./, "process"],
  [/\bBun\.(?!YAML\b)/, "Bun (other than Bun.YAML)"],
  [/\bDate\.now\s*\(/, "Date.now()"],
  [/\bnew Date\s*\(\s*\)/, "new Date()"],
  [/\bMath\.random\s*\(/, "Math.random()"],
  [/\bfetch\s*\(/, "fetch()"],
  [/\brequire\s*\(/, "require()"],
  [/\bimport\s*\(/, "dynamic import()"],
];

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : p.endsWith(".ts") ? [p] : [];
  });
}

export function pureRoots(): string[] {
  return ROOTS.flatMap((r) => walk(join(SRC, r))).filter((f) => !f.endsWith(".io.ts"));
}

function importsOf(code: string): string[] {
  const out: string[] = [];
  const re = /(?:^|\n)\s*(?:import|export)\s[^;]*?from\s*["']([^"']+)["']|(?:^|\n)\s*import\s*["']([^"']+)["']/g;
  for (let m = re.exec(code); m; m = re.exec(code)) out.push((m[1] ?? m[2])!);
  return out;
}

/** Problems in the closure of `roots` over relative imports. */
export function purityProblems(roots: string[]): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  const queue = [...roots];
  while (queue.length > 0) {
    const file = queue.shift()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const rel = relative(SRC, file);
    if (file.endsWith(".io.ts")) problems.push(`${rel}: an IO half reached from a pure file`);
    const code = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
    for (const spec of importsOf(code)) {
      if (spec.startsWith(".")) {
        const target = resolve(dirname(file), spec);
        if (!existsSync(target)) problems.push(`${rel}: unresolved import ${spec}`);
        else queue.push(target);
      } else if (!ALLOWED_PACKAGES.has(spec)) {
        problems.push(`${rel}: imports ${spec}`);
      }
    }
    for (const [re, what] of FORBIDDEN_CODE) if (re.test(code)) problems.push(`${rel}: uses ${what}`);
  }
  return problems;
}

describe("purity of imports", () => {
  test("kernel, loader and pure vocab files reach no IO", () => {
    expect(purityProblems(pureRoots())).toEqual([]);
  });

  test("schema is pure (the kernel and loader import it)", () => {
    expect(purityProblems(walk(join(SRC, "schema")))).toEqual([]);
  });

  test("the scanner catches IO", () => {
    // journal and util do IO: scanning them as if pure must report problems
    const problems = purityProblems([join(SRC, "journal", "append.ts")]);
    expect(problems.some((p) => p.includes("imports node:fs"))).toBe(true);
    expect(purityProblems([join(SRC, "util", "clock.ts")]).some((p) => p.includes("process"))).toBe(true);
  });
});
