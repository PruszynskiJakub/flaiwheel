/**
 * A door's receipt id is its module's declaration (SPEC §5, products), never a door name in the kernel.
 */
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { receiptId } from "../../src/kernel/products.ts";
import { DOORS, type DoorModule } from "../../src/vocab/index.ts";

const held = { id: "J7", versions: { head: "C1", base: "B1", tree: "T1" } };

describe("receipt ids come from the door's declaration", () => {
  // SPEC §5: open-pr the head commit it pushed; update-branch the base it merged; the others their door.finished
  const table: [string, string][] = [
    ["open-pr", "C1"],
    ["update-branch", "B1"],
    ["mark-ready", "J7"],
    ["label", "J7"],
    ["split", "J7"],
    ["merge-into-parent", "J7"],
  ];
  for (const [door, id] of table) {
    test(`${door} -> ${id}`, () => {
      expect(receiptId(DOORS[door], held)).toBe(id);
    });
  }

  test("every registered door is in the table", () => {
    expect(Object.keys(DOORS).sort()).toEqual(table.map(([d]) => d).sort());
  });

  test("a door declaring a version key reads that key", () => {
    const tree: Pick<DoorModule, "receiptVersion"> = { receiptVersion: "head" };
    expect(receiptId(tree, { id: "J1", versions: { head: "H9" } })).toBe("H9");
  });

  test("a declared key with no version falls back to the entry id", () => {
    expect(receiptId(DOORS["open-pr"], { id: "J2", versions: { base: "B1" } })).toBe("J2");
    expect(receiptId(DOORS["update-branch"], { id: "J3" })).toBe("J3");
  });

  test("no declaration, or no module: the entry id", () => {
    expect(receiptId({}, held)).toBe("J7");
    expect(receiptId(undefined, held)).toBe("J7");
  });
});

describe("src/kernel names no door", () => {
  const KERNEL = resolve(import.meta.dir, "..", "..", "src", "kernel");
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((n) => {
      const p = join(dir, n);
      return statSync(p).isDirectory() ? walk(p) : p.endsWith(".ts") ? [p] : [];
    });
  const files = walk(KERNEL);

  test("there are kernel files to scan", () => {
    expect(files.length).toBeGreaterThan(0);
  });

  for (const door of Object.keys(DOORS)) {
    test(door, () => {
      // as a string literal: a door name the kernel could compare a producer with
      const re = new RegExp(`["'\`]${door}["'\`]`);
      const hits = files.filter((f) => re.test(readFileSync(f, "utf8")));
      expect(hits).toEqual([]);
    });
  }
});
