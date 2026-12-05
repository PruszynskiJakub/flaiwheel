/**
 * Fan-out experiment, chunk 4 (fanout-goals §1-§3): the first end-to-end chain through the CLI only, over real git.
 * norn's counterpart: 'two slices from slice files to the story branch'. An epic's writer/slice writes spec.md and
 * slices.json (s1; s2 after s1); after the owner approves, split starts two children whose builders each commit a
 * file; each slice lands on story/issue-1 with a --no-ff merge, s2 only after s1 has landed; the epic then reviews
 * the integrated tree, opens its own PR into main, and closes merged.
 */
import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import type { ScriptStep } from "../../src/adapters/harness-scripted.ts";
import { git } from "../../src/util/git.ts";
import { CliWorld, entryLines } from "../helpers/cli-world.ts";

let w: CliWorld | undefined;
afterEach(() => {
  w?.cleanup();
  w = undefined;
});

const SLICES = {
  slices: [
    { id: "s1", title: "Add a", depends_on: [] },
    { id: "s2", title: "Add b", depends_on: ["s1"] },
  ],
};

const build = (file: string): ScriptStep[] => [
  { write: { path: file, content: `${file}\n` } },
  { commit: `add ${file}` },
  { cli: ["check", "tests"] },
  { cli: ["end", "ok"] },
];

const CHAIN_AGENTS: Record<string, ScriptStep[][]> = {
  "writer/slice@issue-1": [
    [
      { write: { path: "spec.md", content: "# Two files\n\nAdd a.txt, then b.txt.\n" } },
      { write: { path: "slices.json", content: `${JSON.stringify(SLICES, null, 2)}\n` } },
      { cli: ["end", "ok"] },
    ],
  ],
  "builder@issue-1-s1": [build("a.txt")],
  "builder@issue-1-s2": [build("b.txt")],
  judge: [[{ cli: ["end", "ok"] }]],
};

const remoteRef = (cw: CliWorld, ref: string) => git(["rev-parse", ref], { cwd: join(cw.root, "remote.git") });

test("two slices from slice files to the story branch", () => {
  const cw = (w = new CliWorld({
    agents: CHAIN_AGENTS,
    files: { "ok.txt": "ok\n" }, // test.sh greps ok.txt: each slice's `check tests` passes on its own file
    issues: { 1: { title: "Two files", labels: ["flaiwheel", "epic"], assignee: "you", body: "Add a.txt and b.txt." } },
  }));
  const ticks: string[][] = [];
  const tick = (): string[] => {
    const out = cw.tick();
    ticks.push(out);
    return out;
  };
  /** The index of the first tick with a line matching `re`, and the line's position across all output. */
  const where = (re: RegExp): { tick: number; at: number } => {
    let at = 0;
    for (let i = 0; i < ticks.length; i++) {
      for (const l of ticks[i]!) {
        if (re.test(l)) return { tick: i, at };
        at++;
      }
    }
    throw new Error(`no line ${re} in:\n${ticks.map((t) => t.join("\n")).join("\n---\n")}`);
  };

  tick();
  expect(entryLines(ticks[0]!).at(-1)).toMatch(/^issue-1:\d+ runtime waiting spec-approved for owner · spec [0-9a-f]{64}$/);
  cw.ok(["approve", "issue-1", "spec-approved"]);
  // ticks until quiet: the epic waits for its owner at ready-approved
  for (let i = 0; i < 15 && !ticks.at(-1)!.some((l) => /runtime waiting ready-approved/.test(l)); i++) tick();
  expect(ticks.at(-1)!.some((l) => /^issue-1:\d+ runtime waiting ready-approved for owner/.test(l))).toBe(true);
  cw.ok(["approve", "issue-1", "ready-approved"]);
  tick();
  const epicPr = cw.forge().forSubject("issue-1");
  expect(epicPr?.base).toBe("main");
  cw.ok(["world", "merge", String(epicPr!.number)]);
  let last: string[] = [];
  for (let i = 0; i < 6; i++) {
    last = tick();
    if (last.join("\n") === "nothing to do") break;
  }
  expect(last).toEqual(["nothing to do"]);

  // the children are printed whole right after the split door that made them, once; they work from the next tick
  const split = where(/^issue-1:\d+ runtime door\.finished split issue-1\/split\/1 ok · children: s1, s2$/);
  const s1Started = where(/^issue-1-s1:2 runtime subject\.started slice "Two files \/ Add a"/);
  const s2Started = where(/^issue-1-s2:2 runtime subject\.started slice "Two files \/ Add b"/);
  expect(s1Started.tick).toBe(split.tick);
  expect(s2Started.tick).toBe(split.tick);
  expect(s1Started.at).toBeGreaterThan(split.at);
  for (const re of [/^issue-1-s1:1 /, /^issue-1-s1:2 /, /^issue-1-s2:1 /, /^issue-1-s2:2 /]) {
    expect(ticks.flat().filter((l) => re.test(l))).toHaveLength(1);
  }
  expect(where(/^issue-1-s1:\d+ runtime run\.started issue-1-s1-r1 builder /).tick).toBe(split.tick + 1);

  // s2's builder starts only once s1 has landed
  const s1Landed = where(/^issue-1-s1:\d+ runtime subject\.closed landed$/);
  const s2Builder = where(/^issue-1-s2:\d+ runtime run\.started issue-1-s2-r1 builder /);
  expect(s2Builder.at).toBeGreaterThan(s1Landed.at);

  // the forge: both slice PRs into story/issue-1 and merged, the epic's into main
  const prs = cw.forge().list().map((p) => ({ number: p.number, base: p.base, state: p.state }));
  expect(prs).toEqual([
    { number: 1, base: "story/issue-1", state: "merged" },
    { number: 2, base: "story/issue-1", state: "merged" },
    { number: 3, base: "main", state: "merged" },
  ]);

  // the remote's story/issue-1: two --no-ff merges, holding both files
  const remote = join(cw.root, "remote.git");
  const story = remoteRef(cw, "refs/heads/story/issue-1");
  expect(git(["rev-list", "--merges", "--count", story], { cwd: remote })).toBe("2");
  const files = git(["ls-tree", "--name-only", story], { cwd: remote }).split("\n");
  expect(files).toContain("a.txt");
  expect(files).toContain("b.txt");

  // closed reasons
  const closed = (subject: string) => cw.entries(subject).findLast((e) => e.kind === "subject.closed");
  expect(closed("issue-1-s1")?.data).toEqual({ reason: "landed" });
  expect(closed("issue-1-s2")?.data).toEqual({ reason: "landed" });
  expect(closed("issue-1")?.data).toEqual({ reason: "merged" });
}, 300_000);
