/** GhError's message (src/adapters/gh.ts): one line, without gh's hint blocks (live run 7, findings 6 and 10). */
import { describe, expect, test } from "bun:test";
import { GhError, oneLine } from "../../src/adapters/gh.ts";

describe("GhError", () => {
  test("a two-line stderr gives a one-line message", () => {
    const err = new GhError(["issue", "list", "--repo", "you/home"], 1, "error connecting to api.github.com\ncheck your internet connection or https://githubstatus.com\n");
    expect(err.message).toBe("gh issue list failed (1): error connecting to api.github.com check your internet connection or https://githubstatus.com");
    expect(err.message).not.toContain("\n");
  });

  test("gh's hint block is dropped, with the lines under it", () => {
    const stderr = "hint: try `gh event listen` to follow this PR\n  as it changes\n\nno pull requests found for branch \"story/issue-1\"\r\n";
    expect(oneLine(stderr)).toBe('no pull requests found for branch "story/issue-1"');
    expect(new GhError(["pr", "view", "1"], 1, stderr).message).toBe('gh pr view failed (1): no pull requests found for branch "story/issue-1"');
  });

  test("only a hint: no output", () => {
    expect(new GhError(["pr", "view", "1"], 1, "hint: something\n").message).toBe("gh pr view failed (1): no output");
  });
});
