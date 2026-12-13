/**
 * Setup (ruling R19) through the CLI: repo.yaml's `setup:` runs in every tree before anything runs in it. A run
 * launches whatever setup did: `run.started` records it and the brief says a failure; a check whose setup failed
 * fails without running, and the `if-fails:` edge sends the code back with `check <name> at <tree>: setup failed`.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Entry } from "../../src/schema/index.ts";
import { CliWorld, CODE_RUN, SPEC_RUN } from "../helpers/cli-world.ts";
import { REPO } from "../helpers/load.ts";

let w: CliWorld | undefined;
afterEach(() => {
  w?.cleanup();
  w = undefined;
});

type Started = Extract<Entry, { kind: "run.started" }>["data"];
const started = (cw: CliWorld): Started[] => cw.entries().flatMap((e) => (e.kind === "run.started" ? [e.data] : []));
const withSetup = (setup: string) => REPO.replace("checks:", `setup: ${JSON.stringify(setup)}\nchecks:`);
const STUCK = [{ cli: ["end", "stuck", "--note", "enough"] }];

describe("setup (ruling R19)", () => {
  test("no setup: no setup field on run.started, no setup.log, no brief line", () => {
    w = new CliWorld({ agents: { spec: [SPEC_RUN] } });
    w.tick();
    const [s] = started(w);
    expect(s).not.toHaveProperty("setup");
    expect(existsSync(join(w.state, "runs", "issue-1-r1", "setup.log"))).toBe(false);
    expect(readFileSync(join(w.state, "runs", "issue-1-r1", "brief.md"), "utf8")).not.toContain("Setup");
  }, 60_000);

  test("a passing setup runs before each run, in the copy and in the worktree, and is recorded on run.started", () => {
    w = new CliWorld({
      repo: withSetup("mkdir -p deps && pwd >> deps/where && echo set up"),
      files: { ".gitignore": "deps/\n" },
      agents: { spec: [SPEC_RUN], code: [[{ cli: ["brief"] }, { cli: ["end", "stuck", "--note", "look"] }]] },
    });
    w.tick();
    w.ok(["approve", "issue-1", "spec-approved"]);
    w.tick();
    const runs = started(w);
    expect(runs.map((s) => [s.run, s.workspace, s.setup])).toEqual([
      ["issue-1-r1", "copy", { ok: true, log: join(w.state, "runs", "issue-1-r1", "setup.log") }],
      ["issue-1-r2", "worktree", { ok: true, log: join(w.state, "runs", "issue-1-r2", "setup.log") }],
    ]);
    for (const r of ["issue-1-r1", "issue-1-r2"]) {
      expect(readFileSync(join(w.state, "runs", r, "setup.log"), "utf8")).toBe("set up\n");
      expect(readFileSync(join(w.state, "runs", r, "brief.md"), "utf8")).not.toContain("Setup");
    }
    expect(readFileSync(join(w.state, "runs", "issue-1-r2", "inputs", "repo.md"), "utf8")).toContain(
      "- setup, run first in every tree (yours too): `mkdir -p deps && pwd >> deps/where && echo set up`",
    );
  }, 90_000);

  test("a failing setup: the run launches and its brief says so; the check fails unrun; rework says setup failed", () => {
    w = new CliWorld({
      repo: withSetup("echo installing; exit 3"),
      agents: { spec: [SPEC_RUN], code: [CODE_RUN, STUCK] },
    });
    const cw = w;
    const first = cw.tick();
    expect(first.some((l) => l.includes("cannot launch"))).toBe(false);
    const log1 = join(cw.state, "runs", "issue-1-r1", "setup.log");
    expect(started(cw)[0]!.setup).toEqual({ ok: false, log: log1, reason: "exit 3" });
    expect(readFileSync(log1, "utf8")).toBe("installing\n");
    expect(readFileSync(join(cw.state, "runs", "issue-1-r1", "brief.md"), "utf8")).toContain(
      `Setup failed (exit 3): log at ${log1}; fix it if your work needs it.`,
    );
    cw.ok(["approve", "issue-1", "spec-approved"]);
    cw.tick();
    // the check's evidence: failed, setup: false, its log ends with why
    const checks = cw.entries().flatMap((e) => (e.kind === "evidence" && e.data.goal === "tests" ? [e.data] : []));
    expect(checks.length).toBeGreaterThan(0);
    const detail = checks[0]!.detail as Record<string, unknown>;
    expect(checks[0]!.ok).toBe(false);
    expect(detail.setup).toBe(false);
    expect(readFileSync(detail.log as string, "utf8")).toBe("installing\nsetup failed (exit 3); tests not run\n");
    // the rework run, planned by the `if-fails:` edge, reads why
    cw.tick();
    const rework = started(cw).find((s) => s.goal === "code" && s.run !== "issue-1-r2");
    expect(rework).toBeDefined();
    const tree = checks[0]!.versions["$files"]!;
    const md = readFileSync(join(cw.state, "runs", rework!.run, "inputs", "rework.md"), "utf8");
    expect(md).toContain(`## check tests at ${tree}: setup failed`);
    expect(readFileSync(join(cw.state, "runs", rework!.run, "brief.md"), "utf8")).toContain(`- check tests at ${tree.slice(0, 12)}: setup failed (exit 3); tests not run`);
  }, 90_000);

  test("a conflict at run.started (an entry written during setup): setup runs once, one setup.log, one run.started", () => {
    // setup counts its runs outside the tree, then writes a journal entry, as a tick or an owner command would
    const J = '"$FLAIWHEEL_STATE/journals/issue-1.jsonl"';
    const line = `{"v":1,"seq":%d,"id":"issue-1:%d","at":"2026-12-04T10:00:00.000Z","issue":"issue-1","author":"world","kind":"observed","data":{"name":"probe","key":"x","value":1}}`;
    const setup = `echo x >> "$FLAIWHEEL_STATE/setup-count"; n=$(($(wc -l < ${J}) + 1)); printf '${line}\\n' $n $n >> ${J}; echo set up`;
    w = new CliWorld({ repo: withSetup(setup), agents: { spec: [SPEC_RUN] } });
    const cw = w;
    cw.tick();
    expect(readFileSync(join(cw.state, "setup-count"), "utf8")).toBe("x\n");
    const log = join(cw.state, "runs", "issue-1-r1", "setup.log");
    expect(readFileSync(log, "utf8")).toBe("set up\n");
    expect(started(cw).map((s) => [s.run, s.setup])).toEqual([["issue-1-r1", { ok: true, log }]]);
    const kinds = cw.entries().map((e) => e.kind);
    expect(kinds.indexOf("observed", kinds.indexOf("run.planned"))).toBeLessThan(kinds.indexOf("run.started"));
  }, 60_000);
});

describe("the run's tmp folder (SPEC §10.3, §13)", () => {
  test("a scripted run and its setup see TMPDIR, TMP and TEMP at runs/<run>/tmp/, kept after end ok and the copy's removal", () => {
    w = new CliWorld({
      repo: withSetup('echo "$TMPDIR"'),
      agents: { spec: [[{ sh: 'echo "$TMPDIR $TMP $TEMP"; touch "$TMPDIR/scratch"' }, ...SPEC_RUN]] },
    });
    const tmp = join(w.state, "runs", "issue-1-r1", "tmp");
    const out = w.tick();
    expect(out).toContain(`  |   ${tmp} ${tmp} ${tmp}`);
    expect(readFileSync(join(w.state, "runs", "issue-1-r1", "setup.log"), "utf8")).toBe(`${tmp}\n`);
    expect(w.entries().some((e) => e.kind === "run.ended" && e.data.status === "ok")).toBe(true);
    expect(existsSync(join(w.state, "copies", "issue-1-r1"))).toBe(false);
    expect(existsSync(join(tmp, "scratch"))).toBe(true);
  }, 60_000);
});
