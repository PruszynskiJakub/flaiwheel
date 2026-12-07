import { describe, expect, test } from "bun:test";
import { resolveExecutor } from "../../src/loader/index.ts";
import type { ExecutorEntry } from "../../src/schema/index.ts";

/** SPEC §3's example. */
const SPEC: Record<string, ExecutorEntry> = {
  opus: { harness: "claude", model: "opus" },
  sonnet: { harness: "claude", model: "sonnet" },
  default: "sonnet",
  coder: ["opus", "sonnet"],
};

const chain = (executors: Record<string, ExecutorEntry>, by: string) => {
  const r = resolveExecutor(executors, by);
  if (!r.ok) throw new Error(r.message);
  return r.chain.map((c) => `${c.entry}:${c.harness}:${c.model ?? "-"}`);
};

describe("executor resolution (SPEC §3)", () => {
  test("a definition", () => {
    expect(chain(SPEC, "opus")).toEqual(["opus:claude:opus"]);
    expect(chain({ coder: { harness: "scripted" } }, "coder")).toEqual(["coder:scripted:-"]);
  });

  test("an alias", () => {
    expect(chain({ ...SPEC, fast: "sonnet" }, "fast")).toEqual(["sonnet:claude:sonnet"]);
  });

  test("an undefined name falls back to default", () => {
    expect(chain(SPEC, "reviewer")).toEqual(["sonnet:claude:sonnet"]);
    expect(chain({ default: { harness: "scripted" } }, "writer")).toEqual(["default:scripted:-"]);
  });

  test("a list is a fallback, in order", () => {
    expect(chain(SPEC, "coder")).toEqual(["opus:claude:opus", "sonnet:claude:sonnet"]);
  });

  test("a nested alias and list flatten in order; a definition reached twice is tried once", () => {
    const ex: Record<string, ExecutorEntry> = {
      a: { harness: "claude", model: "a" },
      b: { harness: "claude", model: "b" },
      c: { harness: "scripted" },
      pair: ["b", "c"],
      alias: "pair",
      coder: ["a", "alias", "b"],
    };
    expect(chain(ex, "coder")).toEqual(["a:claude:a", "b:claude:b", "c:scripted:-"]);
  });

  test("a loop", () => {
    expect(resolveExecutor({ coder: "x", x: ["y"], y: "coder" }, "coder")).toEqual({
      ok: false,
      code: "executor-loop",
      message: "executors loop: coder -> x -> y -> coder",
    });
    expect(resolveExecutor({ default: "default" }, "reviewer")).toMatchObject({ ok: false, code: "executor-loop" });
  });

  test("an unknown name in a list or alias doesn't fall back to default", () => {
    expect(resolveExecutor({ ...SPEC, coder: ["opus", "nope"] }, "coder")).toEqual({
      ok: false,
      code: "unknown-executor",
      message: "executor coder names nope, which executors: doesn't define",
    });
    expect(resolveExecutor({ ...SPEC, fast: "nope" }, "fast")).toMatchObject({ ok: false, code: "unknown-executor" });
  });

  test("undefined with no default", () => {
    expect(resolveExecutor({ opus: SPEC.opus! }, "coder")).toEqual({
      ok: false,
      code: "no-executor",
      message: "by: coder resolves to no executor (not defined and no default)",
    });
    expect(resolveExecutor({}, "toString")).toMatchObject({ ok: false, code: "no-executor" });
  });
});
