import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { diffId, git, gitRaw, revParse, treeOf } from "../../src/util/git.ts";
import { commitFiles, initRepo } from "../helpers/git-repo.ts";
import { makeTmp } from "../helpers/tmp.ts";

let tmp: ReturnType<typeof makeTmp>;
let repo: string;

beforeEach(() => {
  tmp = makeTmp();
  repo = tmp.dir;
  initRepo(repo, { "a.txt": "one\ntwo\nthree\n", "b.txt": "b\n" });
  git(["checkout", "-q", "-b", "story/issue-1"], { cwd: repo });
  commitFiles(repo, { "a.txt": "one\nTWO\nthree\n", "ok.txt": "ok\n" }, "work");
});
afterEach(() => tmp.cleanup());

describe("git identity", () => {
  test("commits carry the fixed identity", () => {
    expect(git(["log", "-1", "--format=%an <%ae> / %cn <%ce>"], { cwd: repo })).toBe(
      "flaiwheel <flaiwheel@localhost> / flaiwheel <flaiwheel@localhost>",
    );
  });
  test("gitRaw does not throw; git does", () => {
    expect(gitRaw(["rev-parse", "nope"], { cwd: repo }).code).not.toBe(0);
    expect(() => revParse(repo, "nope")).toThrow();
  });
});

describe("diff id (§5)", () => {
  test("stable for the same change, empty for none", () => {
    const d = diffId(repo, "main", "story/issue-1");
    expect(d).toMatch(/^[0-9a-f]{40}$/);
    expect(diffId(repo, "main", "story/issue-1")).toBe(d);
    expect(diffId(repo, "main", "main")).toBeNull();
  });

  test("a clean merge of the base keeps the diff id and changes the tree", () => {
    const d1 = diffId(repo, "main", "story/issue-1");
    const t1 = treeOf(repo, "story/issue-1");
    git(["checkout", "-q", "main"], { cwd: repo });
    commitFiles(repo, { "other.txt": "x\n" }, "base moves");
    git(["checkout", "-q", "story/issue-1"], { cwd: repo });
    git(["merge", "-q", "--no-edit", "main"], { cwd: repo });
    expect(diffId(repo, "main", "story/issue-1")).toBe(d1);
    expect(treeOf(repo, "story/issue-1")).not.toBe(t1);
  });

  test("a conflict resolution changes the diff id", () => {
    const d1 = diffId(repo, "main", "story/issue-1");
    git(["checkout", "-q", "main"], { cwd: repo });
    commitFiles(repo, { "a.txt": "one\nzwei\nthree\n" }, "base edits the same line");
    git(["checkout", "-q", "story/issue-1"], { cwd: repo });
    const m = gitRaw(["merge", "--no-edit", "main"], { cwd: repo });
    expect(m.code).not.toBe(0);
    writeFileSync(join(repo, "a.txt"), "one\nTWO and zwei\nthree\n");
    git(["add", "a.txt"], { cwd: repo });
    git(["commit", "-q", "--no-edit"], { cwd: repo });
    const d2 = diffId(repo, "main", "story/issue-1");
    expect(d2).toMatch(/^[0-9a-f]{40}$/);
    expect(d2).not.toBe(d1);
  });
});
