/**
 * The golden runner (SPEC §15): plays one scenario directory through the CLI only, as subprocesses, and returns its
 * normalised outputs. Scenario format: test/golden/README.md.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { z } from "zod";
import { LocalForge } from "../../src/adapters/forge-local.ts";
import { AgentsFile } from "../../src/adapters/harness-scripted.ts";
import { LocalTracker } from "../../src/adapters/tracker-local.ts";
import { isBuiltin, readBuiltin } from "../../src/config/read.ts";
import { readJournal } from "../../src/journal/index.ts";
import { copyText, flaiwheelVersion } from "../../src/runtime/policy-copy.ts";
import { authorRun, isIssueId, RunId } from "../../src/schema/index.ts";
import { statePaths } from "../../src/util/fs.ts";
import { git, gitRaw } from "../../src/util/git.ts";
import { HOME_GITCONFIG } from "../helpers/cli-world.ts";
import { REPO } from "../helpers/load.ts";
import { makeTmp } from "../helpers/tmp.ts";
import { Normalizer } from "./normalize.ts";

export const SCENARIOS_DIR = join(import.meta.dir, "scenarios");
const CLI = resolve(import.meta.dir, "../../src/cli.ts");

const Issue = z.strictObject({
  title: z.string(),
  labels: z.array(z.string()).default([]),
  assignee: z.string().nullable().default(null),
  body: z.string().default(""),
});

/**
 * A home policy file: its text, or a copy of a built-in as `flaiwheel policy copy` writes it (header line included)
 * with some lines changed: `replace` maps an exact line of the built-in to the text that stands for it (one or more
 * lines, so a goal can be added after one). GOLDENS shows only the changed lines of a copy.
 */
const PolicyFile = z.union([
  z.string(),
  z.strictObject({ copy: z.string().refine(isBuiltin, "a built-in policy's name"), replace: z.record(z.string(), z.string()).default({}) }),
]);
type PolicyFile = z.infer<typeof PolicyFile>;

/** The text of a `PolicyFile`; a line of `replace` that is not in the built-in is an error in the scenario. */
export function policyText(f: PolicyFile): string {
  if (typeof f === "string") return f;
  const name = f.copy as Parameters<typeof readBuiltin>[0];
  let text = copyText(name, readBuiltin(name), flaiwheelVersion());
  for (const [from, to] of Object.entries(f.replace)) {
    const lines = text.split("\n");
    const at = lines.indexOf(from);
    if (at < 0) throw new Error(`scenario: built-in ${name} has no line ${JSON.stringify(from)}`);
    lines.splice(at, 1, to);
    text = lines.join("\n");
  }
  return text;
}

const Step = z.union([
  z.strictObject({ tick: z.number().int().min(1), fault: z.string().optional(), out: z.string().optional() }),
  z.strictObject({ owner: z.array(z.string()).min(1), out: z.string().optional() }),
  z.strictObject({ world: z.array(z.string()).min(1), label: z.string().optional() }),
  z.strictObject({ edit: z.strictObject({ path: z.string().min(1), content: PolicyFile }) }),
  z.strictObject({ advance: z.string().regex(/^[1-9][0-9]*[smhd]$/) }),
  z.strictObject({ snapshot: z.literal("waiting.md"), as: z.string().min(1) }),
  z.strictObject({ issue: z.number().int().min(1), labels: z.array(z.string()) }),
  z.strictObject({ issue: z.number().int().min(1), assignee: z.string().nullable() }),
  z.strictObject({
    fact: z.enum(["waiting-md", "prs", "runs", "ended", "journal", "path", "issue", "remote"]),
    goal: z.string().optional(),
    branch: z.string().optional(),
    atLocal: z.boolean().optional(),
    merge: z.boolean().optional(),
    containsBase: z.boolean().optional(),
    files: z.array(z.string()).optional(),
    number: z.number().int().min(1).optional(),
    labels: z.array(z.string()).optional(),
    comments: z.number().int().min(0).optional(),
    issue: z.string().refine(isIssueId, "an issue id: issue-<n>").optional(),
    contains: z.array(z.string()).optional(),
    lacks: z.array(z.string()).optional(),
    empty: z.boolean().optional(),
    count: z.number().int().min(0).optional(),
    kind: z.string().optional(),
    states: z.array(z.string()).optional(),
    goals: z.array(z.string()).optional(),
    executors: z.array(z.string()).optional(),
    workspaces: z.array(z.enum(["worktree", "copy"])).optional(),
    harnesses: z.array(z.string()).optional(),
    models: z.array(z.string().nullable()).optional(),
    run: RunId.optional(),
    path: z.string().optional(),
    exists: z.boolean().optional(),
    /** the file at `path` is the built-in's copy as `policy copy` writes it, byte for byte */
    copyOf: z.string().refine(isBuiltin, "a built-in policy's name").optional(),
    note: z.string().optional(),
  }),
]);
export type Step = z.infer<typeof Step>;

export const Scenario = z.strictObject({
  description: z.string(),
  /** extra repo files committed in C0 (path → content) */
  files: z.record(z.string(), z.string()).default({}),
  /** home policies by file name under `.flaiwheel/policies/` */
  policies: z.record(z.string(), PolicyFile).optional(),
  /** `.flaiwheel/repo.yaml` content (default: owner you, checks tests: sh test.sh, scripted executors) */
  repo: z.string().optional(),
  /** tracker issues by number (default: #1 "Add ok file", labelled flaiwheel and policy:story, assigned to you) */
  issues: z.record(z.string().regex(/^[1-9][0-9]*$/), Issue).optional(),
  steps: z.array(Step).min(1),
});
export type Scenario = z.infer<typeof Scenario>;

export const DEFAULT_ISSUES = { "1": { title: "Add ok file", labels: ["flaiwheel", "policy:story"], assignee: "you", body: "Please add ok.txt." } };

export interface GoldenResult {
  name: string;
  /** normalised outputs by expected-file name: `transcript.txt` and every `out`/`snapshot` file */
  files: Record<string, string>;
  /** facts that didn't hold, each a readable sentence */
  factFailures: string[];
  /** id → normalised name */
  names: Record<string, string>;
  cleanup: () => void;
}

const quote = (a: string): string => (/^[\w@%+=:,./<>-]+$/.test(a) ? a : JSON.stringify(a));

const UNIT: Record<string, number> = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };

export function loadScenario(dir: string): { scenario: Scenario; agentsPath: string } {
  const scenario = Scenario.parse(JSON.parse(readFileSync(join(dir, "scenario.json"), "utf8")));
  const agentsPath = join(dir, "agents.json");
  if (existsSync(agentsPath)) AgentsFile.parse(JSON.parse(readFileSync(agentsPath, "utf8")));
  return { scenario, agentsPath };
}

function write(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

/** Play the scenario in `dir` in a fresh temp dir; the caller calls `cleanup`. */
export function runScenario(dir: string): GoldenResult {
  const name = dir.split("/").at(-1)!;
  const { scenario, agentsPath } = loadScenario(dir);
  const tmp = makeTmp("flaiwheel-golden-");
  const root = tmp.dir;
  const remote = join(root, "remote.git");
  const repo = join(root, "repo");
  const state = join(root, "state");

  // the shared setup of GOLDENS.md
  mkdirSync(remote);
  git(["init", "-q", "--bare", "-b", "main"], { cwd: remote });
  git(["clone", "-q", remote, repo], { cwd: root });
  git(["checkout", "-q", "-B", "main"], { cwd: repo });
  const files: Record<string, string> = {
    "test.sh": "grep -qx ok ok.txt\n",
    ".flaiwheel/repo.yaml": scenario.repo ?? REPO,
    ...Object.fromEntries(Object.entries(scenario.policies ?? {}).map(([f, t]) => [`.flaiwheel/policies/${f}`, policyText(t)])),
    ...scenario.files,
  };
  for (const [p, c] of Object.entries(files)) write(join(repo, p), c);
  git(["add", "-A"], { cwd: repo });
  git(["commit", "-q", "-m", "C0"], { cwd: repo });
  git(["push", "-q", "origin", "main"], { cwd: repo });
  const c0 = git(["rev-parse", "HEAD"], { cwd: repo });
  const t0 = git(["rev-parse", "HEAD^{tree}"], { cwd: repo });
  const tracker = new LocalTracker(join(repo, "issues"));
  for (const [n, i] of Object.entries(scenario.issues ?? DEFAULT_ISSUES)) tracker.write(Number(n), Issue.parse(i));

  writeFileSync(join(root, ".gitconfig"), HOME_GITCONFIG); // an identity for a script's own git (cli-world.ts)
  let offset = 0;
  const env = (extra: Record<string, string> = {}): Record<string, string> => {
    const e: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("FLAIWHEEL_") && !k.startsWith("GIT_")) e[k] = v;
    return {
      ...e,
      HOME: root, // nothing from the real home
      FLAIWHEEL_STATE: state,
      FLAIWHEEL_AGENTS: agentsPath,
      ...(offset ? { FLAIWHEEL_NOW: new Date(Date.now() + offset).toISOString() } : {}),
      ...extra,
    };
  };
  const cli = (args: string[], extra: Record<string, string> = {}) => {
    const p = Bun.spawnSync([process.execPath, CLI, ...args], { cwd: repo, env: env(extra), stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    return { code: p.exitCode ?? -1, stdout: p.stdout.toString(), stderr: p.stderr.toString() };
  };

  const norm = new Normalizer([repo, remote], { [c0]: "C0", [t0]: "T0" }, [root, tmp.dir]);
  const blocks: string[] = [];
  const outFiles: Record<string, string> = {};
  const factFailures: string[] = [];
  const block = (command: string, r: { code: number; stdout: string; stderr: string }, showOutput = true): string => {
    const lines = [`$ ${command}`];
    if (showOutput || r.code !== 0) {
      if (r.stdout) lines.push(r.stdout.replace(/\n$/, ""));
      if (r.stderr) lines.push(r.stderr.replace(/\n$/, ""));
    }
    if (r.code !== 0) lines.push(`[exit ${r.code}]`);
    return norm.text(lines.join("\n"));
  };
  const waitingMd = () => (existsSync(statePaths(state).waiting) ? readFileSync(statePaths(state).waiting, "utf8") : "");

  scenario.steps.forEach((step, index) => {
    const where = `step ${index + 1}`;
    if ("tick" in step) {
      for (let k = 0; k < step.tick; k++) {
        const r = cli(["tick"], step.fault ? { FLAIWHEEL_FAULT: step.fault } : {});
        const b = block(`${step.fault ? `FLAIWHEEL_FAULT=${step.fault} ` : ""}flaiwheel tick`, r);
        blocks.push(b);
        if (step.out) outFiles[step.out] = `${b.split("\n").slice(1).join("\n")}\n`;
      }
    } else if ("owner" in step) {
      const r = cli(step.owner);
      const b = block(`flaiwheel ${step.owner.map(quote).join(" ")}`, r);
      blocks.push(b);
      if (step.out) outFiles[step.out] = `${b.split("\n").slice(1).join("\n")}\n`;
    } else if ("world" in step) {
      const r = cli(["world", ...step.world]);
      blocks.push(block(`world: ${step.label ?? step.world.join(" ")}`, r, false));
    } else if ("edit" in step) {
      write(join(repo, step.edit.path), policyText(step.edit.content));
    } else if ("advance" in step) {
      offset += Number(step.advance.slice(0, -1)) * UNIT[step.advance.slice(-1)]!;
    } else if ("issue" in step && !("fact" in step)) {
      const { number: _, ...was } = tracker.get(step.issue);
      if ("labels" in step) {
        tracker.write(step.issue, { ...was, labels: step.labels });
        blocks.push(`$ issue: #${step.issue} labels ${step.labels.join(", ")}`);
      } else {
        tracker.write(step.issue, { ...was, assignee: step.assignee });
        blocks.push(`$ issue: #${step.issue} assignee ${step.assignee ?? "none"}`);
      }
    } else if ("snapshot" in step) {
      outFiles[step.as] = norm.text(waitingMd());
    } else {
      const fail = (msg: string) => factFailures.push(`${where} (${step.fact}${step.note ? `: ${step.note}` : ""}): ${msg}`);
      const issue = step.issue ?? "issue-1";
      switch (step.fact) {
        case "waiting-md": {
          const w = waitingMd();
          for (const t of step.contains ?? []) if (!w.includes(t)) fail(`waiting.md lacks ${JSON.stringify(t)}:\n${w}`);
          for (const t of step.lacks ?? []) if (w.includes(t)) fail(`waiting.md has ${JSON.stringify(t)}:\n${w}`);
          if (step.empty === true && w !== "") fail(`waiting.md is not empty:\n${w}`);
          break;
        }
        case "prs": {
          const prs = new LocalForge(state).list();
          if (step.count !== undefined && prs.length !== step.count) fail(`${prs.length} PRs, expected ${step.count}`);
          if (step.states && JSON.stringify(prs.map((p) => p.state)) !== JSON.stringify(step.states)) {
            fail(`PR states ${JSON.stringify(prs.map((p) => p.state))}, expected ${JSON.stringify(step.states)}`);
          }
          for (const t of step.lacks ?? []) {
            for (const p of prs) if (p.title.includes(t) || p.body.includes(t)) fail(`PR #${p.number}'s title or body has ${JSON.stringify(t)}`);
          }
          // the last PR's body holds each `contains` text
          for (const t of step.contains ?? []) {
            const last = prs.at(-1);
            if (!last?.body.includes(t)) fail(`the last PR's body ${JSON.stringify(last?.body)} lacks ${JSON.stringify(t)}`);
          }
          break;
        }
        case "runs": {
          // the `run.started` entries, in order: their goals, and (when given) executors, workspaces, harnesses, models
          const started = readJournal(statePaths(state), issue).flatMap((e) => (e.kind === "run.started" ? [e.data] : []));
          const check = (what: string, want: unknown[] | undefined, got: unknown[]) => {
            if (want !== undefined && JSON.stringify(got) !== JSON.stringify(want)) fail(`run ${what} ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`);
          };
          check("goals", step.goals ?? [], started.map((d) => d.goal));
          check("executors", step.executors, started.map((d) => d.executor));
          check("workspaces", step.workspaces, started.map((d) => d.workspace));
          check("harnesses", step.harnesses, started.map((d) => d.harness));
          check("models", step.models, started.map((d) => d.model));
          break;
        }
        case "ended": {
          // a run's `run.ended`: the delivered files it names (sorted; [] = no `files`), each the sha256 of out/<file>
          const run = step.run ?? `${issue}-r1`;
          const ended = readJournal(statePaths(state), issue).find((e) => e.kind === "run.ended" && (e.run === run || authorRun(e.author) === run));
          if (ended?.kind !== "run.ended") {
            fail(`${run} has no run.ended`);
            break;
          }
          const files = ended.data.files ?? {};
          const names = Object.keys(files).sort();
          if (step.files !== undefined && JSON.stringify(names) !== JSON.stringify(step.files)) fail(`run.ended of ${run} names files ${JSON.stringify(names)}, expected ${JSON.stringify(step.files)}`);
          if (step.files !== undefined && step.files.length === 0 && ended.data.files !== undefined) fail(`run.ended of ${run} has a files key`);
          for (const n of names) {
            const p = join(statePaths(state).run(run).out, n);
            const sha = existsSync(p) ? createHash("sha256").update(readFileSync(p)).digest("hex") : "(missing)";
            if (sha !== files[n]) fail(`run.ended of ${run} records ${n} as ${files[n]}, but out/${n} is ${sha}`);
          }
          break;
        }
        case "journal": {
          const exists = existsSync(statePaths(state).journal(issue));
          if (step.exists !== undefined && exists !== step.exists) fail(`journal of ${issue} ${exists ? "exists" : "is missing"}`);
          if (step.count !== undefined) {
            const entries = exists ? readJournal(statePaths(state), issue) : [];
            const ofGoal = (e: (typeof entries)[number]) => step.goal === undefined || (e.data as { goal?: unknown }).goal === step.goal;
            const n = step.kind ? entries.filter((e) => e.kind === step.kind && ofGoal(e)).length : entries.length;
            const what = `${step.kind ?? "entries"}${step.goal !== undefined ? ` for ${step.goal}` : ""}`;
            if (n !== step.count) fail(`${n} ${what} in ${issue}, expected ${step.count}`);
          }
          break;
        }
        case "issue": {
          const r = tracker.read(step.number ?? 1);
          if (!r?.ok) {
            fail(`issue #${step.number ?? 1} can't be read`);
            break;
          }
          if (step.labels && JSON.stringify(r.issue.labels) !== JSON.stringify(step.labels)) fail(`labels ${JSON.stringify(r.issue.labels)}, expected ${JSON.stringify(step.labels)}`);
          if (step.comments !== undefined && r.issue.comments.length !== step.comments) fail(`${r.issue.comments.length} comments, expected ${step.comments}`);
          break;
        }
        case "remote": {
          // a branch on the bare remote: at the local branch's head, a merge commit, containing the remote's base
          const branch = step.branch ?? `story/${issue}`;
          const at = gitRaw(["rev-parse", "--verify", "-q", `refs/heads/${branch}^{commit}`], { cwd: remote });
          if (at.code !== 0) {
            fail(`no ${branch} on the remote`);
            break;
          }
          const sha = at.stdout.trim();
          if (step.atLocal !== undefined) {
            const local = git(["rev-parse", `refs/heads/${branch}`], { cwd: repo });
            if ((local === sha) !== step.atLocal) fail(`the remote's ${branch} is ${norm.text(sha)}, the local one ${norm.text(local)}`);
          }
          if (step.merge !== undefined) {
            const parents = git(["rev-list", "--parents", "-n", "1", sha], { cwd: remote }).split(" ").length - 1;
            if ((parents > 1) !== step.merge) fail(`the remote's ${branch} (${norm.text(sha)}) has ${parents} parent(s)`);
          }
          if (step.containsBase !== undefined) {
            const base = git(["rev-parse", "refs/heads/main"], { cwd: remote });
            const has = gitRaw(["merge-base", "--is-ancestor", base, sha], { cwd: remote }).code === 0;
            if (has !== step.containsBase) fail(`the remote's ${branch} ${has ? "contains" : "lacks"} the base ${norm.text(base)}`);
          }
          if (step.files !== undefined) {
            // the files the PR's diff holds: the branch against its merge base with the remote's base
            const changed = git(["diff", "--name-only", `refs/heads/main...${sha}`], { cwd: remote }).split("\n").filter(Boolean);
            if (JSON.stringify(changed) !== JSON.stringify(step.files)) fail(`the remote's ${branch} changes ${changed.join(", ") || "nothing"}, not ${step.files.join(", ")}`);
          }
          break;
        }
        case "path": {
          const p = (step.path ?? "").replaceAll("<state>", state).replaceAll("<repo>", repo);
          if (step.exists !== undefined && existsSync(p) !== step.exists) fail(`${step.path} ${existsSync(p) ? "exists" : "is missing"}`);
          if (step.empty === true && existsSync(p) && readdirSync(p).length > 0) fail(`${step.path} is not empty: ${readdirSync(p).join(", ")}`);
          if (step.copyOf !== undefined) {
            const text = existsSync(p) ? readFileSync(p, "utf8") : "(missing)";
            if (text !== policyText({ copy: step.copyOf, replace: {} })) fail(`${step.path} is not the copy of built-in ${step.copyOf} under its header:\n${text}`);
          }
          if (step.contains || step.lacks) {
            const text = existsSync(p) ? readFileSync(p, "utf8") : "";
            const real = (t: string) => t.replaceAll("<state>", realpathSync(state)).replaceAll("<repo>", realpathSync(repo));
            for (const t of step.contains ?? []) if (!text.includes(real(t))) fail(`${step.path} lacks ${JSON.stringify(t)}:\n${norm.text(text)}`);
            for (const t of step.lacks ?? []) if (text.includes(real(t))) fail(`${step.path} holds ${JSON.stringify(t)}`);
          }
          break;
        }
      }
    }
  });

  // GOLDENS setup (SPEC §10.2): every brief is at most 4096 bytes, has its Rules and How to end whole, names its skills only
  const runsDir = join(state, "runs");
  for (const run of existsSync(runsDir) ? readdirSync(runsDir).sort() : []) {
    const file = join(runsDir, run, "brief.md");
    if (!existsSync(file)) continue;
    const text = readFileSync(file, "utf8");
    const bytes = Buffer.byteLength(text);
    if (bytes > 4096) factFailures.push(`every brief (${run}): ${bytes} bytes, over 4096`);
    const rules = text.indexOf("\n## Rules\n");
    const end = text.indexOf("\n## How to end\n");
    if (rules < 0 || end < rules || !/\n- A usage limit is not stuck: .*\n/.test(text) || !/\nRun `flaiwheel end` once, on its own/.test(text)) {
      factFailures.push(`every brief (${run}): its Rules and How to end are not whole`);
    }
    // GOLDENS setup (SPEC §10.5): a skill is named only, one hint line `Use the [flaiwheel:]<name> skill.`, and
    // nothing else about it. A brief may name none (triage, a goal with no `skills:`).
    const skillLines = text.split("\n").filter((l) => /^Use the .*\bskill\b/.test(l));
    const bad = skillLines.filter((l) => !/^Use the (flaiwheel:)?[a-z][a-z0-9-]* skill\.$/.test(l));
    if (bad.length > 0 || /SKILL\.md|Done when/.test(text)) {
      factFailures.push(`every brief (${run}): its skills are not named only as Use the [flaiwheel:]<name> skill.${bad.length ? ` (${bad.join(" | ")})` : ""}`);
    }
  }

  return {
    name,
    files: { "transcript.txt": `${blocks.join("\n\n")}\n`, ...outFiles },
    factFailures,
    names: norm.table(),
    cleanup: tmp.cleanup,
  };
}

/** Every scenario directory (one holding a scenario.json), in name order. */
export function scenarioDirs(): string[] {
  if (!existsSync(SCENARIOS_DIR)) return [];
  return readdirSync(SCENARIOS_DIR)
    .filter((d) => existsSync(join(SCENARIOS_DIR, d, "scenario.json")))
    .sort()
    .map((d) => join(SCENARIOS_DIR, d));
}
