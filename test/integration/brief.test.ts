/**
 * The brief (SPEC §10.2; NOTES, Rulings 2026-12-05, D4) through the CLI: a writer's, a builder's, a judge's and a
 * decider's brief compared with snapshots in test/integration/briefs/ (temp paths, commits, diff ids and hashes
 * normalised), the History cut, Answers already given, a goal's `do:` text and skills, and the installed mode.
 * `FLAIWHEEL_BRIEF_ACTUAL=<dir>` writes the actual briefs there for reading; the test never writes a snapshot.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ScriptStep } from "../../src/adapters/harness-scripted.ts";
import { readHistory } from "../../src/kernel/index.ts";
import { buildBrief } from "../../src/runtime/brief.ts";
import { openRuntime, subjectContext } from "../../src/runtime/repo.ts";
import { SKILL_MARKER } from "../../src/runtime/skills.ts";
import { git } from "../../src/util/git.ts";
import { CliWorld, HAPPY } from "../helpers/cli-world.ts";

let w: CliWorld | undefined;
afterEach(() => {
  w?.cleanup();
  w = undefined;
});

const SNAPSHOTS = join(import.meta.dir, "briefs");
const brief = (cw: CliWorld, run: string) => readFileSync(join(cw.home, "runs", run, "brief.md"), "utf8");

function normalise(cw: CliWorld, text: string): string {
  return text
    .split(cw.home)
    .join("<home>")
    .split(cw.repo)
    .join("<repo>")
    .replace(/\b[0-9a-f]{64}\b/g, "<hash>")
    .replace(/\b[0-9a-f]{40}\b/g, "<sha>");
}

/** Compare each run's brief with its snapshot (all dumped first, when asked, so one mismatch hides none). */
function matchSnapshots(cw: CliWorld, runs: Record<string, string>): void {
  const dump = process.env.FLAIWHEEL_BRIEF_ACTUAL;
  const got = Object.entries(runs).map(([name, run]) => ({ name, text: brief(cw, run), actual: normalise(cw, brief(cw, run)) }));
  if (dump) {
    mkdirSync(dump, { recursive: true });
    for (const g of got) writeFileSync(join(dump, `${g.name}.md`), g.actual);
  }
  for (const g of got) {
    expect(Buffer.byteLength(g.text)).toBeLessThanOrEqual(8 * 1024);
    expect(g.actual).toBe(readFileSync(join(SNAPSHOTS, `${g.name}.md`), "utf8"));
  }
}

describe("brief snapshots, one per capability", () => {
  test("writer, builder and judge of GOLDENS 1", () => {
    w = new CliWorld({ agents: { ...HAPPY, builder: [[...HAPPY.builder![0]!.slice(0, -1), { cli: ["end", "ok", "--note", "added ok.txt; test.sh passes"] }]] } });
    w.tick();
    w.ok(["approve", "issue-1", "spec-approved"]);
    w.tick();
    w.tick();
    matchSnapshots(w, { writer: "issue-1-r1", builder: "issue-1-r2", judge: "issue-1-r3" });
  }, 60_000);
  test("a decider of triage", () => {
    w = new CliWorld({
      issues: { 1: { title: "Crash on start", labels: [], assignee: null, body: "The app crashes when I start it." } },
      agents: { decider: [[{ cli: ["outcome", "needs-info", "--note", "Which version, and what does the log say?"] }, { cli: ["end", "ok"] }]] },
    });
    w.tick();
    matchSnapshots(w, { decider: "issue-1-r1" });
  }, 60_000);
});

describe("what a brief carries when it applies", () => {
  test("the skills a goal names and its do: text; skills installed, marked, in the snapshot; run.started records them", () => {
    const team = 'overlays:\n  - goals:\n      review: { with: { skills: [review-security], do: "Look hard at input handling." } }\n';
    w = new CliWorld({ agents: HAPPY, team });
    w.tick();
    w.ok(["approve", "issue-1", "spec-approved"]);
    w.tick();
    w.tick();
    const b = brief(w, "issue-1-r3");
    expect(b).toContain("\n\nLook hard at input handling.\n\nUse the flaiwheel-review, review-security skills. Their text is under Skill below.\n");
    expect(b.split("\n").filter((l) => l.startsWith("## Skill "))).toEqual(["## Skill flaiwheel-review", "## Skill review-security"]);
    expect(Buffer.byteLength(b)).toBeLessThanOrEqual(8 * 1024);
    // both skills whole: a goal's skills are at most 4 KB together, and the brief cuts the handoff, History and body first
    expect(b).toContain("Done when: every open finding is resolved or knowingly left open");
    expect(b).toContain("Done when: every input the diff touches is traced");
    const started = w.entries().find((e) => e.kind === "run.started" && e.data.run === "issue-1-r3")!;
    const skills = (started.data as { skills: { name: string; from: string; hash: string; mode: string }[] }).skills;
    expect(skills.map((s) => [s.name, s.from, s.mode])).toEqual([
      ["flaiwheel-review", "built-in", "inlined"],
      ["review-security", "built-in", "inlined"],
    ]);
    expect(skills[0]!.hash).toMatch(/^[0-9a-f]{64}$/);
  }, 60_000);

  test("a do: text too long for the brief: the last-resort cut keeps How to end whole", () => {
    const team = `overlays:\n  - goals:\n      spec: { with: { do: "${"Mind the edge cases. ".repeat(450)}" } }\n`;
    w = new CliWorld({ agents: HAPPY, team });
    w.tick();
    const b = brief(w, "issue-1-r1");
    expect(Buffer.byteLength(b)).toBeLessThanOrEqual(8 * 1024);
    expect(b).toContain("\n[brief cut at 8 KB]\n\n## How to end\n");
    expect(b).toContain("Commands you may use");
  }, 60_000);

  test("the builder's worktree holds its marked skill, which never reaches a commit", () => {
    w = new CliWorld({ agents: HAPPY });
    w.tick();
    w.ok(["approve", "issue-1", "spec-approved"]);
    w.tick();
    const wt = join(w.home, "worktrees", "issue-1");
    expect(readFileSync(join(wt, ".claude", "skills", "flaiwheel-build", ".gitignore"), "utf8").split("\n")[0]).toBe(SKILL_MARKER);
    expect(git(["diff", "--name-only", "main", "story/issue-1"], { cwd: w.repo })).toBe("ok.txt");
    // the writer's and decider's skills go in the subject folder
    expect(existsSync(join(w.home, "subjects", "issue-1", ".claude", "skills", "flaiwheel-spec", "SKILL.md"))).toBe(true);
  }, 60_000);

  test("a repo's .flaiwheel/skills overrides a built-in; the brief carries the repo's text", () => {
    w = new CliWorld({ agents: HAPPY });
    mkdirSync(join(w.repo, ".flaiwheel", "skills", "flaiwheel-spec"), { recursive: true });
    writeFileSync(join(w.repo, ".flaiwheel", "skills", "flaiwheel-spec", "SKILL.md"), "---\nname: flaiwheel-spec\ndescription: ours\n---\n\nOUR-SPEC-METHOD\n");
    w.tick();
    expect(brief(w, "issue-1-r1")).toContain("OUR-SPEC-METHOD");
    const started = w.entries().find((e) => e.kind === "run.started")!;
    expect((started.data as { skills: { from: string }[] }).skills[0]!.from).toBe("repo");
  }, 60_000);

  test("Answers already given: a question with its answer, so it isn't asked twice", () => {
    const asks: ScriptStep[] = [{ cli: ["ask", "Which file name?"] }, { cli: ["end", "waiting", "--note", "asked which file"] }];
    w = new CliWorld({ agents: { ...HAPPY, writer: [asks, HAPPY.writer![0]!] } });
    w.tick();
    w.ok(["answer", "issue-1", "ok.txt, at the root"]);
    w.tick();
    const b = brief(w, "issue-1-r2");
    expect(b).toContain('## Answers already given\n- issue-1-r1 asked: "Which file name?"\n  the owner answered: "ok.txt, at the root"\n');
    expect(b).toContain("## History\n- issue-1-r1 writer for spec: ended waiting · asked which file\n");
  }, 60_000);

  test("a History line carries the first 160 characters of the run's note", () => {
    const note = `${"n".repeat(150)}0123456789TAIL-NOT-SHOWN`;
    const failing: ScriptStep[] = [{ write: { path: "ok.txt", content: "nope\n" } }, { commit: "try" }, { cli: ["end", "ok", "--note", note] }];
    w = new CliWorld({ agents: { ...HAPPY, builder: [failing, HAPPY.builder![0]!] } });
    w.tick();
    w.ok(["approve", "issue-1", "spec-approved"]);
    w.tick();
    w.tick();
    const b = brief(w, "issue-1-r3");
    expect(b).toContain(`## History\n- issue-1-r1 writer for spec: ended ok\n- issue-1-r2 builder for code: ended ok · ${"n".repeat(150)}0123456789\n`);
    expect(b).not.toContain("TAIL-NOT-SHOWN");
  }, 60_000);

  test("past 8 KB the History lines go, oldest first, before the issue body is cut", () => {
    const failing: ScriptStep[] = [{ write: { path: "ok.txt", content: "nope\n" } }, { commit: "try" }, { cli: ["end", "ok", "--note", "n".repeat(200)] }];
    w = new CliWorld({
      agents: { ...HAPPY, builder: [failing, HAPPY.builder![0]!] },
      issues: { 1: { title: "Add ok file", labels: ["flaiwheel"], assignee: "you", body: `${"body ".repeat(1400)}BODY-END` } },
    });
    w.tick();
    w.ok(["approve", "issue-1", "spec-approved"]);
    w.tick();
    w.tick();
    const b = brief(w, "issue-1-r3");
    expect(Buffer.byteLength(b)).toBeLessThanOrEqual(8 * 1024);
    expect(b).toContain("## History\n- [2 earlier runs left out to fit the 8 KB brief]\n");
    expect(b).toContain("[issue body cut to fit the 8 KB brief; read the whole issue in the tracker]");
    expect(b).not.toContain("BODY-END");
  }, 60_000);

  test("deterministic: the same journal gives the same text, and a claude builder's mode names the skill without inlining it", () => {
    w = new CliWorld({ agents: HAPPY });
    w.tick();
    w.ok(["approve", "issue-1", "spec-approved"]);
    w.tick();
    const rt = openRuntime(w.env(), w.repo);
    const ctx = subjectContext(rt, "issue-1");
    const r2 = readHistory(ctx.journal.entries).runById.get("issue-1-r2")!;
    const cwd = join(w.home, "worktrees", "issue-1");
    expect(buildBrief(rt, ctx, r2, cwd, "inlined")).toBe(buildBrief(rt, subjectContext(rt, "issue-1"), r2, cwd, "inlined"));
    const installed = buildBrief(rt, ctx, r2, cwd, "installed");
    expect(installed).toContain("\nUse the flaiwheel-build skill.\n");
    expect(installed).not.toContain("## Skill ");
  }, 60_000);
});
