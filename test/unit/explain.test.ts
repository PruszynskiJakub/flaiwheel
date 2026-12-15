/**
 * `policy explain` (SPEC §11, GOLDENS 15): the flat graph as a table, in the new words: the verb in `does`, `requires`
 * as written, the effective `redo-when` (a verb's default printed where the policy left it out), `if-fails`, people
 * last, and each goal's description under its row. The expected block is GOLDENS 15's, copied byte for byte, and
 * checked against GOLDENS.md so the two can't drift.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { explainPolicy } from "../../src/loader/index.ts";
import { HOME_STORY_MIGRATIONS, load, REPO } from "../helpers/load.ts";

const EXPECTED = `
story (13 goals) from .flaiwheel/policies/story.yaml, a copy of built-in story

 #  goal                does                            requires                                                  redo-when             notes
 1  spec                make spec.md by writer                                                                                          skills: flaiwheel-spec
 2  spec-approved       ask $owner                      spec                                                      spec
 3  code                make $code by coder             spec-approved                                             spec-approved         skills: flaiwheel-build
 4  tests               run tests                       code                                                      $files                if-fails code
 5  review              make $findings by reviewer      tests                                                     $change               if-fails code; skills: flaiwheel-review
 6  description         make pr.md by writer            review                                                    $change               skills: flaiwheel-pr
 7  pr                  act $open-pr                    description                                               description, $branch  if-fails code
 8  up-to-date          act $update-branch              pr                                                        $main, $files         if-fails code
 9  comments            wait-for $pr-comments-resolved  pr                                                                              if-fails code
10  ready-approved      ask $owner                      pr                                                        $change               people last: after tests, review, description
11  migration-approved  ask $owner                      code                                                      $change               people last: after tests, review, description
                        the owner reads the story's database migrations, if any, before the PR is marked ready
12  ready               act $mark-ready                 ready-approved, up-to-date, comments, migration-approved
13  merged              wait-for $pr-merged             ready                                                                           wait 3d

done: merged · limits: rework 2, time 60m, wait 3d
wakes: tracker issue, base main, branch story/<issue>, forge PR comments, forge PR merged`.slice(1);

function goldenBlock(): string {
  const md = readFileSync(join(import.meta.dir, "..", "..", "docs", "GOLDENS.md"), "utf8");
  const start = md.indexOf("$ flaiwheel policy explain story\n");
  const end = md.indexOf("\n\n$ flaiwheel tick", start);
  expect(start).toBeGreaterThan(0);
  return md.slice(start, end).split("\n").slice(1).join("\n");
}

function explain(policies: Record<string, string>, name: string): string {
  const e = explainPolicy(load({ policies }), name, { base: "main" });
  if (!e.ok) throw new Error(e.error);
  return e.text;
}

describe("policy explain", () => {
  test("the expected block is GOLDENS 15's", () => {
    expect(EXPECTED).toBe(goldenBlock());
  });

  test("story with the home copy, byte for byte (GOLDENS 15)", () => {
    expect(explain({ "story.yaml": HOME_STORY_MIGRATIONS }, "story")).toBe(EXPECTED);
  });

  test("defaults left out of the file are printed: tests $files, up-to-date $main and $files, review $change", () => {
    const text = explain({}, "story");
    expect(text.split("\n")[0]).toBe("story (12 goals), built-in");
    expect(text).toMatch(/\n 4 {2}tests +run tests +code +\$files +if-fails code\n/);
    expect(text).toMatch(/\n 8 {2}up-to-date +act \$update-branch +pr +\$main, \$files +if-fails code\n/);
    expect(text).toMatch(/\n 1 {2}spec +make spec\.md by writer +skills: flaiwheel-spec\n/);
    expect(text).toContain("done: merged · limits: rework 2, time 60m, wait 3d");
  });

  test("triage: an AI goal that makes comment.md; the comment action redone on it", () => {
    const text = explain({}, "triage");
    expect(text).toContain("triage (2 goals), built-in\n");
    expect(text).toMatch(/ 1 {2}answer +make comment\.md by writer\n/);
    expect(text).toMatch(/ 2 {2}comment +act \$comment +answer +answer\n/);
    expect(text).toContain("done: comment · limits: rework 0, time 30m\nwakes: tracker issue");
  });

  test("hotfix: code requires nothing", () => {
    const text = explain({}, "hotfix");
    expect(text.split("\n")[3]).toMatch(/^ 1 {2}code +make \$code by coder +skills: flaiwheel-build$/);
    expect(text).toContain("done: merged · limits: rework 1, time 30m, wait 3d");
  });

  test("unknown and refused policies", () => {
    expect(explainPolicy(load(), "nope")).toEqual({ ok: false, error: "unknown policy nope" });
    const e = explainPolicy(load({ repo: REPO.replace("tests: sh test.sh", "lint: x") }), "story");
    expect(e.ok).toBe(false);
    if (!e.ok) expect(e.error.split("\n")[0]).toBe("story is refused:");
  });
});
