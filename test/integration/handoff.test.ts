/**
 * The handoff (SPEC §10.7; NOTES, Rulings 2026-12-05, D5) through the CLI: seeded by the launcher, a section
 * rewritten in place by `flaiwheel handoff`, carried to the next run of the goal, and `end` refused over 8 KB.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ScriptStep } from "../../src/adapters/harness-scripted.ts";
import { HANDOFF_SECTIONS, handoffSection, setHandoffSection } from "../../src/runtime/handoff.ts";
import { CliWorld, HAPPY } from "../helpers/cli-world.ts";

let w: CliWorld | undefined;
afterEach(() => {
  w?.cleanup();
  w = undefined;
});

const handoffOf = (cw: CliWorld, run: string) => readFileSync(join(cw.home, "runs", run, "handoff.md"), "utf8");
const inputOf = (cw: CliWorld, run: string, file: string) => readFileSync(join(cw.home, "runs", run, "inputs", file), "utf8");
const failing: ScriptStep[] = [{ write: { path: "ok.txt", content: "nope\n" } }, { commit: "add ok.txt" }];

describe("the handoff file (unit)", () => {
  test("a section is replaced in place; the others and the order stay", () => {
    const seed = "# Handoff: code\n\n## Goal\nmake it\n\n## Proof\n\n## Easy to miss\n\n## Not proven yet\n\n## Notes\nold\n\n## Resume\n";
    const t = setHandoffSection(seed, "proof", "tests went red first: test.sh");
    expect(t).toBe("# Handoff: code\n\n## Goal\nmake it\n\n## Proof\ntests went red first: test.sh\n\n## Easy to miss\n\n## Not proven yet\n\n## Notes\nold\n\n## Resume\n");
    expect(setHandoffSection(t, "notes", "new")).toContain("## Notes\nnew\n");
  });
  test("a body line that reads as a heading is escaped, so it doesn't split the section", () => {
    const seed = setHandoffSection("# Handoff: code\n", "goal", "make it");
    const t = setHandoffSection(seed, "notes", "see below\n## Proof\nnot a section");
    expect(handoffSection(t, "notes")).toBe("see below\n\\## Proof\nnot a section");
    expect(handoffSection(t, "proof")).toBe("");
  });
});

describe("the handoff through the CLI", () => {
  test("seeded with the headings and the goal; `flaiwheel handoff` rewrites a section; the next run of the goal gets it", () => {
    const r2: ScriptStep[] = [...failing, { cli: ["handoff", "proof", "test.sh fails: ok.txt says nope"] }, { cli: ["handoff", "resume", "write ok, not nope"] }, { cli: ["end", "ok", "--note", "committed ok.txt"] }];
    w = new CliWorld({ agents: { ...HAPPY, builder: [r2, HAPPY.builder![0]!] } });
    w.tick();
    // the writer's seed: the six headings, Goal filled in
    const seed = handoffOf(w, "issue-1-r1");
    expect(seed.split("\n").filter((l) => l.startsWith("## "))).toEqual(HANDOFF_SECTIONS.map(([, h]) => `## ${h}`));
    expect(seed).toContain('## Goal\n`spec` of issue-1 ("Add ok file"), made true by the writer.');
    w.ok(["approve", "issue-1", "spec-approved"]);
    const t = w.tick();
    expect(t).toContain(`  | $ flaiwheel handoff proof "test.sh fails: ok.txt says nope"`);
    const ended = w.entries().find((e) => e.kind === "run.ended" && e.run === "issue-1-r2")!;
    expect((ended.data as { handoff?: string }).handoff).toBe(join(w.home, "runs", "issue-1-r2", "handoff.md"));
    expect(handoffOf(w, "issue-1-r2")).toContain("## Proof\ntest.sh fails: ok.txt says nope\n");
    // the writer never wrote to its handoff: no path in its run.ended
    expect((w.entries().find((e) => e.kind === "run.ended" && e.run === "issue-1-r1")!.data as { handoff?: string }).handoff).toBeUndefined();
    w.tick(); // r3, the builder's rework of code
    expect(handoffOf(w, "issue-1-r3")).toBe(handoffOf(w, "issue-1-r2"));
    // D8: the brief names the earlier handoff and history by path; their text is in the run's input files
    const brief = readFileSync(join(w.home, "runs", "issue-1-r3", "brief.md"), "utf8");
    expect(brief).toContain("handoff.md: what issue-1-r2 left for the next run of `code`; pick up from its Resume.");
    expect(brief).not.toContain("write ok, not nope");
    expect(inputOf(w, "issue-1-r3", "handoff.md")).toBe(handoffOf(w, "issue-1-r2"));
    expect(inputOf(w, "issue-1-r3", "history.md")).toContain("- issue-1-r2 builder for code: ended ok\n  committed ok.txt\n");
  }, 60_000);

  test("a crashed run leaves what it had written: the retry is seeded with it and its brief shows it", () => {
    const r2: ScriptStep[] = [{ cli: ["handoff", "resume", "half done: ok.txt left"] }, { exit: 3 }];
    w = new CliWorld({ agents: { ...HAPPY, builder: [r2, HAPPY.builder![0]!] } });
    w.tick();
    w.ok(["approve", "issue-1", "spec-approved"]);
    w.tick();
    expect(w.entries().some((e) => e.kind === "run.crashed" && JSON.stringify(e.data).includes('"issue-1-r2"'))).toBe(true);
    w.tick(); // r3, the retry after the crash
    expect(handoffOf(w, "issue-1-r3")).toBe(handoffOf(w, "issue-1-r2"));
    expect(handoffOf(w, "issue-1-r3")).toContain("## Resume\nhalf done: ok.txt left\n");
    const brief = readFileSync(join(w.home, "runs", "issue-1-r3", "brief.md"), "utf8");
    expect(brief).toContain("handoff.md: what issue-1-r2 left for the next run of `code`");
    expect(brief).toContain("- the previous run issue-1-r2 crashed; start again from what is committed");
    expect(inputOf(w, "issue-1-r3", "handoff.md")).toContain("half done: ok.txt left");
  }, 60_000);

  test("a run stopped at the time limit leaves what it had written; one that wrote nothing passes the earlier handoff on", () => {
    const r2: ScriptStep[] = [{ cli: ["handoff", "resume", "half done: ok.txt left"] }, { sleep: 5000 }];
    w = new CliWorld({
      team: "overlays:\n  - limits: { time: 2s }\n",
      agents: { ...HAPPY, builder: [r2, [{ sleep: 5000 }], HAPPY.builder![0]!] },
    });
    w.tick();
    w.ok(["approve", "issue-1", "spec-approved"]);
    w.tick();
    expect(w.entries().some((e) => e.kind === "run.stopped" && JSON.stringify(e.data).includes('"issue-1-r2"'))).toBe(true);
    w.ok(["approve", "issue-1", "escalation"]);
    w.tick(); // r3 is seeded with r2's handoff, writes nothing and is stopped too
    expect(handoffOf(w, "issue-1-r3")).toContain("## Resume\nhalf done: ok.txt left\n");
    expect(w.entries().some((e) => e.kind === "run.stopped" && JSON.stringify(e.data).includes('"issue-1-r3"'))).toBe(true);
    w.ok(["approve", "issue-1", "escalation"]);
    w.tick();
    const brief = readFileSync(join(w.home, "runs", "issue-1-r4", "brief.md"), "utf8");
    expect(brief).toContain("handoff.md: what issue-1-r2 left for the next run of `code`");
    expect(handoffOf(w, "issue-1-r4")).toBe(handoffOf(w, "issue-1-r2"));
  }, 60_000);

  test("an unknown section is a usage error; a judge can write its handoff", () => {
    const judge: ScriptStep[] = [{ cli: ["handoff", "verdict", "x"] }, { cli: ["handoff", "proof", "read the diff"] }, { cli: ["end", "ok"] }];
    w = new CliWorld({ agents: { ...HAPPY, judge: [judge] } });
    w.tick();
    w.ok(["approve", "issue-1", "spec-approved"]);
    w.tick();
    const t = w.tick();
    const at = t.indexOf("  | $ flaiwheel handoff verdict x");
    expect(t[at + 1]).toBe("  |   usage: flaiwheel handoff goal|proof|easy-to-miss|not-proven-yet|notes|resume <text>");
    expect(handoffOf(w, "issue-1-r3")).toContain("## Proof\nread the diff\n");
  }, 60_000);

  test("`end` is refused while the handoff is over 8 KB: exit 1, nothing written", () => {
    const big = "x".repeat(9000);
    const builder: ScriptStep[] = [{ write: { path: "ok.txt", content: "ok\n" } }, { commit: "add ok.txt" }, { cli: ["handoff", "notes", big] }, { cli: ["end", "ok"] }];
    w = new CliWorld({ agents: { ...HAPPY, builder: [builder] } });
    w.tick();
    w.ok(["approve", "issue-1", "spec-approved"]);
    const t = w.tick();
    const at = t.indexOf("  | $ flaiwheel end ok");
    expect(t[at + 1]).toMatch(/^ {2}\| {3}refused: the handoff is \d+ bytes, over 8 KB \(8192\); shorten a section with `flaiwheel handoff <section> <text>`, then end$/);
    expect(t[at + 3]).toBe("  |   [exit 1]");
    expect(w.entries().some((e) => e.kind === "run.ended" && e.run === "issue-1-r2")).toBe(false);
  }, 60_000);

  test("`end --handoff` is gone", () => {
    w = new CliWorld({ agents: { ...HAPPY, writer: [[{ cli: ["end", "ok", "--handoff", "x.md"] }]] } });
    const t = w.tick();
    expect(t.some((l) => l.includes("unknown flag --handoff"))).toBe(true);
    expect(existsSync(join(w.home, "runs", "issue-1-r1", "handoff.md"))).toBe(true);
  }, 60_000);
});
