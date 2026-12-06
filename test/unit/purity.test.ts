/**
 * src/kernel, src/loader and the pure halves of src/vocab do no IO (SPEC §14).
 * A vocab file is pure unless its name ends in `.io.ts`. Every file reachable from a pure file
 * through relative imports must be pure too; the only package allowed is zod.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";

const SRC = resolve(import.meta.dir, "..", "..", "src");
const ROOTS = ["kernel", "loader", "vocab"];
const ALLOWED_PACKAGES = new Set(["zod"]);
const FORBIDDEN_CODE: [RegExp, string][] = [
  [/\bprocess\b/, "process"],
  [/\bglobalThis\b/, "globalThis"],
  [/\bperformance\./, "performance"],
  [/\bcrypto\b/, "crypto"],
  [/\bset(?:Timeout|Interval|Immediate)\s*\(/, "timers"],
  [/\bconsole\./, "console"],
  [/\bimport\.meta\b/, "import.meta"],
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

/** Strip comments, keeping string literals intact (a `//` inside a string is not a comment). */
function stripComments(code: string): string {
  return code.replace(/("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (m, str) => str ?? "");
}

/** Blank the contents of plain string literals, so text in a message is not read as code. */
function blankStrings(code: string): string {
  return code.replace(/"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g, '""');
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
    const code = stripComments(readFileSync(file, "utf8"));
    for (const spec of importsOf(code)) {
      if (spec.startsWith(".")) {
        const target = resolve(dirname(file), spec);
        if (!existsSync(target)) problems.push(`${rel}: unresolved import ${spec}`);
        else queue.push(target);
      } else if (!ALLOWED_PACKAGES.has(spec)) {
        problems.push(`${rel}: imports ${spec}`);
      }
    }
    const bare = blankStrings(code);
    for (const [re, what] of FORBIDDEN_CODE) if (re.test(bare)) problems.push(`${rel}: uses ${what}`);
  }
  return problems;
}

describe("purity of imports", () => {
  test("every pure root exists and holds at least one file", () => {
    for (const r of ROOTS) {
      expect(existsSync(join(SRC, r))).toBe(true);
      expect(walk(join(SRC, r)).filter((f) => !f.endsWith(".io.ts")).length).toBeGreaterThan(0);
    }
  });

  test("kernel, loader and pure vocab files reach no IO", () => {
    expect(purityProblems(pureRoots())).toEqual([]);
  });

  test("the kernel is pure, holds its modules, and imports only schema, vocab, loader and itself", () => {
    const files = walk(join(SRC, "kernel"));
    expect(files.map((f) => relative(join(SRC, "kernel"), f))).toEqual(
      expect.arrayContaining(["findings.ts", "history.ts", "index.ts", "products.ts", "states.ts", "step.ts"]),
    );
    expect(files.some((f) => f.endsWith(".io.ts"))).toBe(false);
    expect(purityProblems(files)).toEqual([]);
    const allowed = ["kernel", "schema", "vocab", "loader"].map((d) => join(SRC, d));
    for (const f of files) {
      for (const spec of importsOf(stripComments(readFileSync(f, "utf8")))) {
        if (!spec.startsWith(".")) {
          expect(`${relative(SRC, f)} imports ${spec}`).toBe(`${relative(SRC, f)} imports zod`);
          continue;
        }
        const target = resolve(dirname(f), spec);
        expect(allowed.some((d) => target.startsWith(`${d}/`))).toBe(true);
      }
    }
  });

  test("no vocab file, pure or IO half, imports src/runtime (their contracts live in src/vocab/context.io.ts)", () => {
    const runtime = join(SRC, "runtime");
    const hits: string[] = [];
    for (const f of walk(join(SRC, "vocab"))) {
      for (const spec of importsOf(stripComments(readFileSync(f, "utf8")))) {
        const target = spec.startsWith(".") ? resolve(dirname(f), spec) : spec;
        if (target === runtime || target.startsWith(`${runtime}/`)) hits.push(`${relative(SRC, f)} imports ${spec}`);
      }
    }
    expect(walk(join(SRC, "vocab")).some((f) => f.endsWith(".io.ts"))).toBe(true);
    expect(hits).toEqual([]);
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

  test("the scanner sees past a // inside a string, and catches every forbidden global", () => {
    const dir = mkdtempSync(join(tmpdir(), "purity-"));
    try {
      const cases: [string, string][] = [
        ['const u = "http://x"; const t = Date.now();', "Date.now()"],
        ["const p = globalThis.process;", "globalThis"],
        ["const t = performance.now();", "performance"],
        ["const id = crypto.randomUUID();", "crypto"],
        ["setTimeout(() => 1, 5);", "timers"],
        ['console.log("x");', "console"],
        ["const d = import.meta.dir;", "import.meta"],
      ];
      for (const [i, [code, what]] of cases.entries()) {
        const f = join(dir, `c${i}.ts`);
        writeFileSync(f, `${code}\n`);
        expect(purityProblems([f]).some((p) => p.endsWith(`uses ${what}`))).toBe(true);
      }
      const ok = join(dir, "ok.ts");
      writeFileSync(ok, 'export const msg = "do not call Date.now() or console.log here"; // process.env\n');
      expect(purityProblems([ok])).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
