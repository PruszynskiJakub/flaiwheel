import { describe, expect, test } from "bun:test";
import { describeWall, diffSources, scanWall, withPaths } from "../../src/vocab/doors/wall.ts";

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

describe("the wall (SPEC §8.1), pure half", () => {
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
    const hits = scanWall(["internal-only", "plan", ""], [
      { file: "notes.txt", text: "INTERNAL-ONLY plan\ninternal-only again\n" },
      { file: "PR title", text: "A Plan" },
    ]);
    expect(hits).toEqual([
      { term: "internal-only", file: "notes.txt" },
      { term: "plan", file: "notes.txt" },
      { term: "plan", file: "PR title" },
    ]);
    expect(describeWall(hits.slice(0, 1))).toBe('wall: "internal-only" in notes.txt');
    expect(scanWall([], [{ file: "a", text: "x" }])).toEqual([]);
  });
});
