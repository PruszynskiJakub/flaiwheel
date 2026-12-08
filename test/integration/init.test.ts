/** `flaiwheel init` (SPEC §11) in a real git repo: what it writes, that the result loads, and its refusal. */
import { afterEach, describe, expect, test, setDefaultTimeout } from "bun:test";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadRepo } from "../../src/config/read.ts";
import { init, repoYaml } from "../../src/runtime/init.ts";
import { git } from "../../src/util/git.ts";
import { makeTmp } from "../helpers/tmp.ts";
import { SPAWNING } from "../helpers/spawning.ts";

setDefaultTimeout(SPAWNING);

let cleanups: Array<() => void> = [];
afterEach(() => {
  for (const c of cleanups) c();
  cleanups = [];
});

function home(): string {
  const t = makeTmp("flaiwheel-init-");
  cleanups.push(t.cleanup);
  const dir = join(t.dir, "home");
  mkdirSync(dir);
  git(["init", "-q", "-b", "main"], { cwd: dir });
  return dir;
}

describe("init", () => {
  test("writes repo.yaml and an empty policies folder, nothing else; the repo.yaml loads", () => {
    const dir = home();
    mkdirSync(join(dir, "src"));
    const r = init({ USER: "you", GIT_CONFIG_GLOBAL: "/dev/null" }, join(dir, "src"));
    expect(r.code).toBe(0);
    expect(r.out).toEqual(["wrote .flaiwheel/repo.yaml (owner you, tracker local issues, executors default: claude)", "made .flaiwheel/policies/"]);
    expect(readFileSync(join(dir, ".flaiwheel/repo.yaml"), "utf8")).toBe(repoYaml("you"));
    expect(readdirSync(join(dir, ".flaiwheel")).sort()).toEqual(["policies", "repo.yaml"]);
    expect(readdirSync(join(dir, ".flaiwheel/policies"))).toEqual([".gitkeep"]);
    expect(existsSync(join(dir, ".gitignore"))).toBe(false);
    const load = loadRepo(dir);
    expect(load.repo).toMatchObject({ owner: "you", tracker: { kind: "local", dir: "issues" }, executors: { default: { harness: "claude" } } });
  });

  test("the owner is git's user.name when set", () => {
    const dir = home();
    const cfg = join(dir, "..", "gitconfig");
    writeFileSync(cfg, "[user]\n\tname = Ada Lovelace\n");
    const r = init({ USER: "you", GIT_CONFIG_GLOBAL: cfg }, dir);
    expect(r.code).toBe(0);
    expect(readFileSync(join(dir, ".flaiwheel/repo.yaml"), "utf8")).toStartWith('owner: "Ada Lovelace"\n');
  });

  test("FLAIWHEEL_REPO names the home", () => {
    const dir = home();
    expect(init({ USER: "you", GIT_CONFIG_GLOBAL: "/dev/null", FLAIWHEEL_REPO: dir }, "/").code).toBe(0);
    expect(existsSync(join(dir, ".flaiwheel/repo.yaml"))).toBe(true);
  });

  test("an existing repo.yaml is refused and left as it was", () => {
    const dir = home();
    mkdirSync(join(dir, ".flaiwheel"));
    writeFileSync(join(dir, ".flaiwheel/repo.yaml"), "owner: me\n");
    const r = init({ USER: "you", GIT_CONFIG_GLOBAL: "/dev/null" }, dir);
    expect(r).toEqual({ code: 3, out: [], err: ["refused: .flaiwheel/repo.yaml already exists; init writes nothing"] });
    expect(readFileSync(join(dir, ".flaiwheel/repo.yaml"), "utf8")).toBe("owner: me\n");
    expect(existsSync(join(dir, ".flaiwheel/policies"))).toBe(false);
  });

  test("outside a git repo it is an error", () => {
    const t = makeTmp("flaiwheel-init-");
    cleanups.push(t.cleanup);
    const r = init({ USER: "you" }, t.dir);
    expect(r.code).toBe(1);
  });
});
