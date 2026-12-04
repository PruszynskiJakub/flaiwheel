/**
 * Golden scenarios (SPEC §15): every directory in test/golden/scenarios is played through the CLI and its
 * normalised outputs are compared with the expected files written by hand from GOLDENS.md. Expected files are never
 * written by this test. `FLAIWHEEL_GOLDEN_ACTUAL=<dir>` dumps the actual outputs to `<dir>/<scenario>/` for reading.
 * Differences listed in a scenario's `known-differences.md` are reported and tolerated, exactly those.
 */
import { test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { compareFile, parseKnownDifferences } from "./compare.ts";
import { runScenario, scenarioDirs } from "./runner.ts";

const ACTUAL = process.env.FLAIWHEEL_GOLDEN_ACTUAL;
/** Files in a scenario dir that are not expected outputs. */
const INPUTS = new Set(["scenario.json", "agents.json", "known-differences.md", "README.md"]);

for (const dir of scenarioDirs()) {
  const name = dir.split("/").at(-1)!;
  test(
    `golden ${name}`,
    () => {
      const run = runScenario(dir);
      try {
        if (ACTUAL) {
          const out = join(resolve(ACTUAL), name);
          if (resolve(out) === resolve(dir)) throw new Error("FLAIWHEEL_GOLDEN_ACTUAL must not be the scenarios folder");
          mkdirSync(out, { recursive: true });
          for (const [f, c] of Object.entries(run.files)) writeFileSync(join(out, f), c);
          writeFileSync(join(out, "names.json"), `${JSON.stringify(run.names, null, 2)}\n`);
        }
        const knownPath = join(dir, "known-differences.md");
        const known = existsSync(knownPath) ? parseKnownDifferences(readFileSync(knownPath, "utf8")) : [];
        const expectedFiles = readdirSync(dir).filter((f) => !INPUTS.has(f)).sort();
        const problems: string[] = [];
        const notes: string[] = [];
        for (const f of expectedFiles) {
          if (!(f in run.files)) problems.push(`${f}: expected file, but the scenario produces no such output (an \`out\` or \`snapshot\` step names it)`);
        }
        for (const f of Object.keys(run.files)) {
          if (!expectedFiles.includes(f)) problems.push(`${f}: produced, but there is no expected file for it (write it from GOLDENS.md)`);
        }
        for (const f of expectedFiles.filter((x) => x in run.files)) {
          const v = compareFile(f, readFileSync(join(dir, f), "utf8"), run.files[f]!, known);
          if (v.unexpected.length || v.missing.length) {
            problems.push(
              [
                v.diff,
                ...v.unexpected.map((d) => `not in known-differences.md: ${d.op} \`${d.text}\``),
                ...v.missing.map((d) => `in known-differences.md but no longer different: ${d.op} \`${d.text}\``),
              ].join("\n"),
            );
          } else if (v.tolerated.length) {
            notes.push(`${name}/${f}: ${v.tolerated.length} known difference line(s) tolerated (known-differences.md)`);
          }
        }
        problems.push(...run.factFailures.map((m) => `fact failed: ${m}`));
        for (const n of notes) console.log(n);
        if (problems.length) {
          const msg = `golden ${name} differs from the paper:\n\n${problems.join("\n\n")}`;
          throw new Error(msg);
        }
      } finally {
        run.cleanup();
      }
    },
    300_000,
  );
}
