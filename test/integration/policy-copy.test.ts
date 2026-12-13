/**
 * `policy copy` and `policy check`'s drift warning (SPEC §4.3, §11) on a real home folder: the copy's header, `--as`,
 * the refusals, and the warning with its diff when the copy's built-in hash no longer matches.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadRepo, readBuiltin } from "../../src/config/read.ts";
import { renderCheck } from "../../src/loader/index.ts";
import { builtinDrift, builtinHash, COPY_HEADER_RE, flaiwheelVersion, policyCopy } from "../../src/runtime/policy-copy.ts";
import { sha256 } from "../../src/util/hash.ts";
import { REPO } from "../helpers/load.ts";

let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "fw-policy-copy-"));
  mkdirSync(join(home, ".flaiwheel"), { recursive: true });
  writeFileSync(join(home, ".flaiwheel", "repo.yaml"), REPO);
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

const copyPath = (name: string) => join(home, ".flaiwheel", "policies", `${name}.yaml`);
const read = (name: string) => readFileSync(copyPath(name), "utf8");

describe("policy copy", () => {
  test("writes the built-in whole under a header naming the version and the built-in's hash", () => {
    const r = policyCopy(home, "story");
    expect(r).toEqual({ code: 0, out: [`wrote .flaiwheel/policies/story.yaml (built-in story, flaiwheel ${flaiwheelVersion()})`] });
    const bytes = readBuiltin("story");
    const hash = sha256(bytes).slice(0, 12);
    expect(builtinHash(bytes)).toBe(hash);
    const pkg = JSON.parse(readFileSync(join(import.meta.dir, "..", "..", "package.json"), "utf8"));
    expect(flaiwheelVersion()).toBe(pkg.version);
    expect(read("story")).toBe(`# from flaiwheel ${pkg.version} built-in story sha256:${hash}\n${bytes.toString("utf8")}`);
    expect(COPY_HEADER_RE.test(read("story").split("\n")[0]!)).toBe(true);
    // the copy loads and replaces the built-in; no drift
    const load = loadRepo(home);
    expect(load.refusals).toEqual([]);
    expect(load.policies.map((p) => [p.name, p.source])).toEqual([
      ["story", ".flaiwheel/policies/story.yaml"],
      ["hotfix", "built-in hotfix"],
      ["triage", "built-in triage"],
    ]);
    expect(builtinDrift(home)).toEqual([]);
  });

  test("--as renames the policy; it ties with its built-in until its starts change", () => {
    const r = policyCopy(home, "story", "docs");
    expect(r.code).toBe(0);
    expect(r.out[0]).toBe(`wrote .flaiwheel/policies/docs.yaml (built-in story, flaiwheel ${flaiwheelVersion()})`);
    const text = read("docs");
    expect(text.split("\n")[0]).toMatch(/^# from flaiwheel \S+ built-in story sha256:[0-9a-f]{12}$/);
    expect(text.split("\n")[1]).toBe("policy: docs");
    expect(loadRepo(home).refusals.map((x) => x.code)).toEqual(["precedence"]);
  });

  test("refused (exit 3): a file that exists, a name that is no built-in", () => {
    expect(policyCopy(home, "story").code).toBe(0);
    const again = policyCopy(home, "story");
    expect(again).toEqual({ code: 3, out: [], err: ["refused: .flaiwheel/policies/story.yaml exists"] });
    expect(policyCopy(home, "pr-delivery")).toEqual({ code: 3, out: [], err: ["refused: pr-delivery is not a built-in policy (built-ins: hotfix, story, triage)"] });
    expect(existsSync(copyPath("pr-delivery"))).toBe(false);
    expect(policyCopy(home, "story", "Bad_Name").code).toBe(2);
  });
});

describe("policy check: a copy whose built-in changed", () => {
  test("warns with the file, the built-in, and a unified diff of the built-in against the copy", () => {
    policyCopy(home, "triage");
    // an older built-in: same text but for one line, with that text's hash
    const text = read("triage").replace(/sha256:[0-9a-f]{12}/, "sha256:000000000000").replace("limits: { rework: 0, time: 30m }", "limits: { rework: 0, time: 20m }");
    writeFileSync(copyPath("triage"), text);
    const w = builtinDrift(home);
    expect(w).toHaveLength(1);
    expect(w[0]!.code).toBe("builtin-changed");
    expect(w[0]!.message).toBe(".flaiwheel/policies/triage.yaml: built-in triage changed since this copy");
    expect(w[0]!.detail).toEqual([
      `--- built-in triage (flaiwheel ${flaiwheelVersion()})`,
      "+++ .flaiwheel/policies/triage.yaml",
      "@@ -4,4 +4,4 @@",
      "   answer:  { make: comment.md, by: writer }",
      "   comment: { act: comment, requires: [answer], redo-when: answer }",
      " done: [comment]",
      "-limits: { rework: 0, time: 30m }",
      "+limits: { rework: 0, time: 20m }",
    ]);
    const report = renderCheck(loadRepo(home), w);
    expect(report.split("\n")[0]).toBe("policy check: 3 policies, 0 refusals, 1 warning");
    expect(report).toContain("warnings:\n  [builtin-changed] .flaiwheel/policies/triage.yaml: built-in triage changed since this copy\n    --- built-in triage");
    expect(report.split("\n").at(-1)).toBe("ok");
  });

  test("a copy made with --as: the built-in's policy: is renamed as in the copy, so only real changes show", () => {
    policyCopy(home, "triage", "ask-back");
    const text = read("ask-back").replace(/sha256:[0-9a-f]{12}/, "sha256:000000000000");
    writeFileSync(copyPath("ask-back"), text);
    const w = builtinDrift(home);
    expect(w).toHaveLength(1);
    expect(w[0]!.message).toBe(".flaiwheel/policies/ask-back.yaml: built-in triage changed since this copy");
    expect(w[0]!.detail).toEqual([]); // the renamed policy: line is no difference
  });

  test("a file without the header, or naming no built-in, is not compared", () => {
    mkdirSync(join(home, ".flaiwheel", "policies"), { recursive: true });
    writeFileSync(copyPath("triage"), readBuiltin("triage").toString("utf8").replace("30m", "20m"));
    writeFileSync(copyPath("other"), `# from flaiwheel 0.1.0 built-in pr-delivery sha256:000000000000\n${readBuiltin("triage").toString("utf8").replace("triage", "other").replace("unlabelled: true", "labels: [other]")}`);
    expect(builtinDrift(home)).toEqual([]);
  });

  test("an old-syntax home file is refused with a pointer to policy copy", () => {
    mkdirSync(join(home, ".flaiwheel", "policies"), { recursive: true });
    writeFileSync(copyPath("story"), "policy: story\nextends: story\ngoals:\n  pr: { door: open-pr, on: description, needs: [review], rework: code }\n");
    const load = loadRepo(home);
    expect(load.ok).toBe(false);
    expect(load.refusals.map((r) => r.message)).toEqual([
      ".flaiwheel/policies/story.yaml: written in the old policy syntax; start from flaiwheel policy copy story (old key: extends)",
    ]);
    expect(renderCheck(load)).toContain("  [old-syntax] .flaiwheel/policies/story.yaml: written in the old policy syntax");
  });
});
