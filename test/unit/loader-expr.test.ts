import { describe, expect, test } from "bun:test";
import { condText, evalIf, parseIf } from "../../src/loader/index.ts";

function conds(e: string | string[]) {
  const r = parseIf(e);
  if (!r.ok) throw new Error(r.error);
  return r.conds;
}

describe("if: expressions", () => {
  test("atom, atom cmp number, not, list = AND", () => {
    expect(conds("paths(migrations/**)")).toEqual([{ kind: "atom", pred: "paths", args: ["migrations/**"] }]);
    expect(conds("size > 400")).toEqual([{ kind: "cmp", pred: "size", args: [], op: ">", value: 400 }]);
    expect(conds("not labels(docs)")).toEqual([{ kind: "not", expr: { kind: "atom", pred: "labels", args: ["docs"] } }]);
    expect(conds(["paths(a/**, b/*)", "size<=10"]).map(condText)).toEqual(["paths(a/**, b/*)", "size <= 10"]);
  });

  test("errors: unknown predicate, arity, types, OR", () => {
    const err = (e: string) => {
      const r = parseIf(e);
      return r.ok ? "ok" : r.error;
    };
    expect(err("colour(red)")).toBe("unknown predicate colour");
    expect(err("policy(a, b)")).toBe("policy takes 1 argument, got 2");
    expect(err("paths")).toBe("paths takes at least 1 argument, got 0");
    expect(err("paths(a) > 3")).toBe("paths is not a number: it can't be compared");
    expect(err("size")).toBe("size is a number: compare it, e.g. size > 400");
    expect(err("paths(a) or paths(b)")).toContain("can't read");
    expect(err("not")).toBe("not needs an expression after it");
  });

  test("evaluation is three-valued over the inputs", () => {
    const c = conds(["paths(migrations/**)", "not labels(docs)"]);
    expect(evalIf(c, { paths: ["migrations/1.sql"], labels: [] })).toBe(true);
    expect(evalIf(c, { paths: ["migrations/1.sql"], labels: ["docs"] })).toBe(false);
    expect(evalIf(c, { paths: ["src/x"] })).toBe(false);
    expect(evalIf(c, { paths: ["migrations/1.sql"] })).toBeUndefined();
    expect(evalIf(conds("size >= 10"), { size: 10 })).toBe(true);
    expect(evalIf(conds("size != 10"), { size: 10 })).toBe(false);
  });
});
