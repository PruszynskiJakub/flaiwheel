/**
 * `flaiwheel policy copy` and `policy check`'s drift warning through the CLI (SPEC §4.3, §11, §15): the header,
 * `--as`, both refusals and the bad `--as`, and the warning with its diff once the copy's built-in hash no longer
 * matches. And a journal an older flaiwheel wrote (`v: 1`) fails every command that reads it (SPEC §6).
 */
import { afterEach, describe, expect, test } from "bun:test";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readBuiltin } from "../../src/config/read.ts";
import { builtinHash, flaiwheelVersion } from "../../src/runtime/policy-copy.ts";
import { statePaths } from "../../src/util/fs.ts";
import { CliWorld } from "../helpers/cli-world.ts";

let w: CliWorld | undefined;
afterEach(() => {
  w?.cleanup();
  w = undefined;
});

const policyFile = (name: string) => join(w!.repo, ".flaiwheel", "policies", `${name}.yaml`);

describe("policy copy through the CLI", () => {
  test("--as writes the built-in under a header, renamed; a second copy and a name that is no built-in exit 3; a bad --as exits 2", () => {
    w = new CliWorld();
    const v = flaiwheelVersion();
    expect(w.ok(["policy", "copy", "story", "--as", "docs"])).toEqual([`wrote .flaiwheel/policies/docs.yaml (built-in story, flaiwheel ${v})`]);
    const bytes = readBuiltin("story").toString("utf8");
    expect(readFileSync(policyFile("docs"), "utf8")).toBe(`# from flaiwheel ${v} built-in story sha256:${builtinHash(readBuiltin("story"))}\n${bytes.replace(/^policy: story$/m, "policy: docs")}`);

    const again = w.run(["policy", "copy", "story", "--as", "docs"]);
    expect(again.code).toBe(3);
    expect(again.stderr).toContain("docs.yaml");

    const nope = w.run(["policy", "copy", "nope"]);
    expect(nope.code).toBe(3);
    expect(nope.stderr.trim()).toBe("refused: nope is not a built-in policy (built-ins: hotfix, story, triage)");
    expect(existsSync(policyFile("nope"))).toBe(false);

    const bad = w.run(["policy", "copy", "story", "--as", "Bad_Name"]);
    expect(bad.code).toBe(2);
    expect(bad.stderr.trim()).toBe("policy copy: --as Bad_Name is not a lower-case kebab name");
    expect(existsSync(policyFile("Bad_Name"))).toBe(false);

    // a usage error comes before a refusal
    const both = w.run(["policy", "copy", "nope", "--as", "Bad_Name"]);
    expect(both.code).toBe(2);
    expect(both.stderr.trim()).toBe("policy copy: --as Bad_Name is not a lower-case kebab name");
  });

  test("policy check warns of a copy whose built-in changed, with a unified diff", () => {
    w = new CliWorld();
    w.ok(["policy", "copy", "story"]);
    const file = policyFile("story");
    const text = readFileSync(file, "utf8");
    // the copy as made from another built-in: its header's hash no longer matches; one line edited
    const header = text.split("\n")[0]!.replace(/sha256:[0-9a-f]{12}/, "sha256:000000000000");
    writeFileSync(file, [header, ...text.split("\n").slice(1)].join("\n").replace("time: 60m", "time: 30m"));
    const r = w.run(["policy", "check"]);
    expect(r.code).toBe(0);
    const out = r.stdout;
    expect(out).toContain(".flaiwheel/policies/story.yaml: built-in story changed since this copy");
    expect(out).toContain(`--- built-in story (flaiwheel ${flaiwheelVersion()})`);
    expect(out).toContain("+++ .flaiwheel/policies/story.yaml");
    expect(out).toContain("-limits: { rework: 2, time: 60m, wait: 3d }");
    expect(out).toContain("+limits: { rework: 2, time: 30m, wait: 3d }");
  });
});

describe("a journal an older flaiwheel wrote (SPEC §6)", () => {
  test("tick and status exit 1 with the refusal line", () => {
    w = new CliWorld();
    const paths = statePaths(w.state);
    mkdirSync(paths.journals, { recursive: true });
    const e = { v: 1, seq: 1, id: "issue-1:1", at: "2026-12-04T10:00:00.000Z", issue: "issue-1", author: "world", kind: "observed", data: { name: "s", key: "k", value: 1 } };
    appendFileSync(paths.journal("issue-1"), `${JSON.stringify(e)}\n`);
    const line = "journal written by an older flaiwheel (v1): finish or abandon its issues before upgrading";
    for (const args of [["tick"], ["status"]]) {
      const r = w.run(args);
      expect([args[0], r.code, r.stderr.trim()]).toEqual([args[0], 1, line]);
    }
  });
});
