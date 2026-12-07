/**
 * `policy explain` (SPEC §11, GOLDENS 15): the flattened graph as a table. The expected block is GOLDENS 15's, copied
 * byte for byte, and checked against GOLDENS.md so the two can't drift.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { explainPolicy } from "../../src/loader/index.ts";
import { load, REPO } from "../helpers/load.ts";

const GOLDEN_HOME = "policy: story\nextends: story\ngoals:\n  migration-approved: { approve: owner, on: code, if: paths(migrations/**) }\n  ready: { door: mark-ready, needs: [ready-approved, up-to-date, comments, migration-approved] }\n";

const EXPECTED = `
story (13 goals) from .flaiwheel/policies/story.yaml, extends built-in story, extends built-in pr-delivery

 #  goal                made by                       on / needs                              makes     source                         notes
 1  spec                by writer: spec.md                                                    text      built-in story                 skills: flaiwheel-spec
 2  spec-approved       approve owner                 on spec (hash)                          decision  built-in story
 3  code                by coder: commits             on spec-approved                        code      built-in story                 skills: flaiwheel-build
 4  tests               check tests                   on code (tree)                          decision  built-in pr-delivery           rework code
 5  review              by reviewer: findings         on code (diff), needs tests             decision  built-in pr-delivery           rework code; skills: flaiwheel-review
 6  description         by writer: pr.md              on code (diff), needs review            text      built-in pr-delivery           skills: flaiwheel-pr
 7  pr                  door open-pr                  on description (hash), needs review;    receipt   built-in pr-delivery           rework code
                                                      implied: code (head)
 8  up-to-date          door update-branch            on base, needs pr; implied: code (tree) receipt   built-in pr-delivery           rework code
 9  comments            observe pr-comments-resolved  needs pr                                value     built-in pr-delivery           rework code
10  ready-approved      approve owner                 on code (diff), needs pr                decision  built-in pr-delivery           people last: after tests, review, description
11  migration-approved  approve owner                 on code (diff)                          decision  .flaiwheel/policies/story.yaml if paths(migrations/**) ✓; people last: after tests, review, description
12  ready               door mark-ready               needs ready-approved, up-to-date,       receipt   .flaiwheel/policies/story.yaml
                                                      comments, migration-approved
13  merged              observe pr-merged             needs ready                             value     built-in pr-delivery           wait 3d

done: merged · limits: rework 2, time 60m, wait 3d
wakes: tracker issue, base main, branch story/<issue>, forge PR comments, forge PR merged`.slice(1);

function goldenBlock(): string {
  const md = readFileSync(join(import.meta.dir, "..", "..", "docs", "GOLDENS.md"), "utf8");
  const start = md.indexOf("$ flaiwheel policy explain story --paths migrations/001.sql\n");
  const end = md.indexOf("\n\n$ flaiwheel tick", start);
  expect(start).toBeGreaterThan(0);
  return md.slice(start, end).split("\n").slice(1).join("\n");
}

function explain(policies: Record<string, string>, name: string, opts: Parameters<typeof explainPolicy>[2] = {}): string {
  const e = explainPolicy(load({ policies }), name, opts);
  if (!e.ok) throw new Error(e.error);
  return e.text;
}

describe("policy explain", () => {
  test("the expected block is GOLDENS 15's", () => {
    expect(EXPECTED).toBe(goldenBlock());
  });

  test("story --paths migrations/001.sql with the home policy, byte for byte (GOLDENS 15)", () => {
    expect(explain({ "story.yaml": GOLDEN_HOME }, "story", { paths: ["migrations/001.sql"], base: "main" })).toBe(EXPECTED);
  });

  test("with --paths src/x.ts, migration-approved is off and ready still lists it (GOLDENS 15)", () => {
    const lines = explain({ "story.yaml": GOLDEN_HOME }, "story", { paths: ["src/x.ts"] }).split("\n");
    expect(lines.find((l) => l.startsWith("11"))).toContain("if paths(migrations/**) ✗");
    const ready = lines.findIndex((l) => l.startsWith("12"));
    expect(`${lines[ready]} ${lines[ready + 1]}`).toContain("migration-approved");
  });

  test("without --paths an if: is unknown", () => {
    const line = explain({ "story.yaml": GOLDEN_HOME }, "story").split("\n").find((l) => l.startsWith("11"));
    expect(line).toContain("if paths(migrations/**) ?");
  });

  test("triage: a files goal by writer, the comment door on its hash", () => {
    const text = explain({}, "triage");
    expect(text).toContain("triage (2 goals) from built-in triage\n");
    expect(text).toMatch(/ 1 {2}answer +by writer: comment\.md +text +built-in triage\n/);
    expect(text).toMatch(/ 2 {2}comment +door comment +on answer \(hash\) +receipt +built-in triage\n/);
    expect(text).toContain("done: comment · limits: rework 0, time 30m\nwakes: tracker issue");
  });

  test("the built-in story: 12 goals, no notes beyond the built-in's", () => {
    const text = explain({}, "story");
    expect(text.split("\n")[0]).toBe("story (12 goals) from built-in story, extends built-in pr-delivery");
    expect(text).toContain("done: merged · limits: rework 2, time 60m, wait 3d");
  });

  test("unknown and refused policies", () => {
    expect(explainPolicy(load(), "nope")).toEqual({ ok: false, error: "unknown policy nope" });
    const e = explainPolicy(load({ repo: REPO.replace("tests: sh test.sh", "lint: x") }), "story");
    expect(e.ok).toBe(false);
  });
});
