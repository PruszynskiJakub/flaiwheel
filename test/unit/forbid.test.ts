import { describe, expect, test } from "bun:test";
import { describeForbidden, diffSources, forbidTerms, scanForbidden, unquotePath, withPaths } from "../../src/vocab/actions/forbid.ts";

const DIFF = `diff --git a/notes.txt b/notes.txt
new file mode 100644
index 0000000..1111111
--- /dev/null
+++ b/notes.txt
@@ -0,0 +1,2 @@
+INTERNAL-ONLY plan
++++ b/fake header
diff --git a/old.txt b/old.txt
deleted file mode 100644
--- a/old.txt
+++ /dev/null
@@ -1 +0,0 @@
-internal-only
diff --git a/ok.txt b/ok.txt
--- a/ok.txt
+++ b/ok.txt
@@ -1 +1 @@
-internal-only was here
+ok
`;

describe("forbidden words (SPEC §8.1), pure half", () => {
  test("paths git quotes or tab-ends in headers come out as the real path, once each", () => {
    const diff = [
      "diff --git \"a/a\\\"b.txt\" \"b/a\\\"b.txt\"",
      "--- /dev/null",
      "+++ \"b/a\\\"b.txt\"",
      "@@ -0,0 +1 @@",
      "+secret",
      "diff --git a/with space.txt b/with space.txt",
      "--- /dev/null",
      "+++ b/with space.txt\t",
      "@@ -0,0 +1 @@",
      "+secret",
      "diff --git \"a/tab\\there.txt\" \"b/tab\\there.txt\"",
      "+++ \"b/tab\\there\\303\\251.txt\"",
      "@@ -0,0 +1 @@",
      "+secret",
    ].join("\n");
    const sources = withPaths(diffSources(diff), ['a"b.txt', "with space.txt", "tab\there\u00e9.txt"]);
    expect(sources.map((s) => s.file)).toEqual(['a"b.txt', "with space.txt", "tab\there\u00e9.txt"]);
    expect(describeForbidden(scanForbidden(["secret"], sources))).toBe('forbidden word "secret" in a"b.txt; forbidden word "secret" in with space.txt; forbidden word "secret" in tab\there\u00e9.txt');
    expect(unquotePath("plain.txt")).toBe("plain.txt");
    expect(unquotePath('"b/x\\\\y"')).toBe("b/x\\y");
  });

  test("added lines per file; removed lines and deleted files are not scanned; a +++ inside a hunk is content", () => {
    expect(diffSources(DIFF)).toEqual([
      { file: "notes.txt", text: "INTERNAL-ONLY plan\n+++ b/fake header\n" },
      { file: "ok.txt", text: "ok\n" },
    ]);
  });

  test("paths are scanned too, also for files without text", () => {
    expect(withPaths(diffSources(DIFF), ["notes.txt", "ok.txt", "secret.bin"]).map((s) => s.file)).toEqual(["notes.txt", "ok.txt", "secret.bin"]);
    expect(withPaths([], ["internal-only/x"])[0]!.text).toBe("internal-only/x\n");
  });

  test("case-insensitive, once per term and file, in source order", () => {
    const hits = scanForbidden(["internal-only", "plan", ""], [
      { file: "notes.txt", text: "INTERNAL-ONLY plan\ninternal-only again\n" },
      { file: "PR title", text: "A Plan" },
    ]);
    expect(hits).toEqual([
      { term: "internal-only", file: "notes.txt" },
      { term: "plan", file: "notes.txt" },
      { term: "plan", file: "PR title" },
    ]);
    expect(describeForbidden(hits.slice(0, 1))).toBe('forbidden word "internal-only" in notes.txt');
    expect(scanForbidden([], [{ file: "a", text: "x" }])).toEqual([]);
  });

  test("the PR title and body are scanned as sources of their own, case-insensitively", () => {
    const hits = scanForbidden(["Internal-Only"], [
      { file: "PR title", text: "internal-only work" },
      { file: "PR body", text: "Notes: INTERNAL-ONLY.\nINTERNAL-ONLY again." },
    ]);
    expect(describeForbidden(hits)).toBe('forbidden word "Internal-Only" in PR title; forbidden word "Internal-Only" in PR body');
  });

  test("the terms come from with: { forbid }; none when absent", () => {
    expect(forbidTerms({ forbid: ["a", "b"] })).toEqual(["a", "b"]);
    expect(forbidTerms({})).toEqual([]);
  });
});
