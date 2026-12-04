/** Process trees (src/util/proctree.ts): a run is stopped with every descendant, in whatever group or session. */
import { afterEach, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { groupAlive, killTree, processTable, treeAlive, treeOf } from "../../src/util/proctree.ts";
import { makeTmp } from "../helpers/tmp.ts";

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

let left: number[] = [];
afterEach(() => {
  for (const pid of left) if (alive(pid)) process.kill(pid, "SIGKILL");
  left = [];
});

test("a descendant in a group of its own: treeAlive sees it, a group kill misses it, killTree stops it", async () => {
  const tmp = makeTmp();
  try {
    const pidFile = join(tmp.dir, "child.pid");
    const script = join(tmp.dir, "parent.js");
    writeFileSync(
      script,
      `const c = require("node:child_process").spawn("sleep", ["30"], { detached: true, stdio: "ignore" });
require("node:fs").writeFileSync(${JSON.stringify(pidFile)}, String(c.pid));
setInterval(() => {}, 1e6);
`,
    );
    const root = Bun.spawn([process.execPath, script], { stdio: ["ignore", "ignore", "ignore"], detached: true });
    left.push(root.pid);
    for (let i = 0; i < 200 && !existsSync(pidFile); i++) await Bun.sleep(25);
    const child = Number(readFileSync(pidFile, "utf8"));
    left.push(child);
    expect(groupAlive(child)).toBe(true); // its own group, not the root's
    expect(treeAlive(root.pid)).toBe(true);
    const signalled = killTree(root.pid);
    expect(signalled).toContain(root.pid);
    expect(signalled).toContain(child);
    for (let i = 0; i < 80 && (alive(child) || treeAlive(root.pid)); i++) await Bun.sleep(25);
    expect(alive(child)).toBe(false);
    expect(treeAlive(root.pid)).toBe(false);
  } finally {
    tmp.cleanup();
  }
});

test("killTree never signals pid 1 or below", () => {
  expect(killTree(1)).toEqual([]);
  expect(killTree(0)).toEqual([]);
});

test("a pid reused by a process that leads no group of that id is never walked or signalled", async () => {
  // `sleep` here is in the test's own group, as a process that took a finished run's pid number would be
  const other = Bun.spawn(["sleep", "30"], { stdio: ["ignore", "ignore", "ignore"] });
  left.push(other.pid);
  expect(treeAlive(other.pid)).toBe(false);
  expect(treeOf(other.pid, processTable()!).size).toBe(0);
  expect(killTree(other.pid)).toEqual([]);
  await Bun.sleep(50);
  expect(alive(other.pid)).toBe(true);
});

test("killTree from inside the tree (flaiwheel end) converges: its own ps is never in the tree", async () => {
  const tmp = makeTmp();
  try {
    const out = join(tmp.dir, "signalled.json");
    const inner = join(tmp.dir, "inner.ts");
    // the inner process is its own group (so the group kill spares it and it can report), a child of the root
    writeFileSync(
      inner,
      `import { killTree } from ${JSON.stringify(join(import.meta.dir, "../../src/util/proctree.ts"))};
const root = Number(process.argv[2]);
const signalled = killTree(root);
require("node:fs").writeFileSync(${JSON.stringify(out)}, JSON.stringify({ self: process.pid, root, signalled }));
`,
    );
    const script = join(tmp.dir, "parent.js");
    writeFileSync(
      script,
      `require("node:child_process").spawn(${JSON.stringify(process.execPath)}, [${JSON.stringify(inner)}, String(process.pid)], { detached: true, stdio: "ignore" });
setInterval(() => {}, 1e6);
`,
    );
    const root = Bun.spawn([process.execPath, script], { stdio: ["ignore", "ignore", "ignore"], detached: true });
    left.push(root.pid);
    for (let i = 0; i < 400 && !existsSync(out); i++) await Bun.sleep(25);
    const r = JSON.parse(readFileSync(out, "utf8")) as { self: number; root: number; signalled: number[] };
    expect(r.signalled.sort()).toEqual([r.root, r.self].sort());
    for (let i = 0; i < 80 && alive(root.pid); i++) await Bun.sleep(25);
    expect(alive(root.pid)).toBe(false);
  } finally {
    tmp.cleanup();
  }
});
