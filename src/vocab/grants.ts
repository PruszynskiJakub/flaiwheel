/**
 * Grants (experiment, docs/wiki/explorations/capabilities-decomposed.md): what a run may do, in words no harness
 * owns, and the workspace and tool policy that follow from them. Pure.
 *
 * A capability module used to declare its runner, its read-only flag, its snapshot at the base, its tool policy and
 * its check command one by one. Here they are derived from one grant set, so they can't disagree, and the rules that
 * make a grant set safe (the invariants) are checked in one place instead of holding by construction in four modules.
 *
 * There is no grant word for an outward effect: those are doors' (SPEC §8), and the doors list is denied on top of
 * every tool policy by the harness (./capabilities/policy.ts).
 */
import { FLAIWHEEL_BASH } from "./capabilities/policy.ts";
import type { CapabilityDecl, CapabilityModule, FolderWord, Runner, ToolPolicy } from "./types.ts";

/** What a run may write: nothing, the subject folder (`subjects/<s>/`), or the subject's worktree (branch `story/<s>`). */
export type WriteScope = "none" | "subject" | "worktree";
/** What a run may execute: read-only commands, those and the repo's check commands, or anything. */
export type ExecScope = "inspect" | "checks" | "any";

export interface Grants {
  write: WriteScope;
  /** The repo, read-only, at the base or at the code's head, besides the run's own cwd. */
  repo?: "base" | "head";
  /** Whether it reads the subject folder when that isn't its cwd (the spec, for a builder or a judge). */
  subject: boolean;
  exec: ExecScope;
  /** `isolated`: no repo CLAUDE.md, settings, hooks or skills; `repo`: the repo's own config loads. */
  config: "isolated" | "repo";
  /** Whether the run's env keeps forge tokens, the SSH agent and git config variables (SPEC §10.3). */
  credentials: boolean;
  /** Globs relative to its cwd: the only paths it may write; absent: its whole write scope. Never in bypass. */
  paths?: readonly string[];
}

/** Where a run works, derived from its grants: never staffed, since evidence is keyed on the version it read. */
export interface Workspace {
  runner: Runner;
  /** A read-only snapshot of the repo at the base besides its cwd (SPEC §10.1, R3). */
  readsRepoAt?: "base";
  readOnly: boolean;
}

export function workspaceOf(g: Grants): Workspace {
  if (g.write === "worktree") return { runner: "worktree", readOnly: false };
  if (g.write === "none" && g.repo === "head") return { runner: "snapshot", readOnly: true };
  return { runner: "subject-folder", ...(g.repo === "base" ? { readsRepoAt: "base" as const } : {}), readOnly: g.write === "none" };
}

/** Whether a run with these grants reads the repo at all: it may then run `flaiwheel check` (SPEC §10.5). */
export function readsRepo(g: Grants): boolean {
  return g.write === "worktree" || g.repo !== undefined;
}

/** What a run may change, as the brief says it before the text product's own files (SPEC §10.1). */
export function mayChangeOf(g: Grants): string {
  switch (g.write) {
    case "worktree":
      // experiment: a path-limited worktree run says which paths (the live probe's brief said "the worktree")
      return g.paths ? `${g.paths.join(", ")} in the worktree, branch story/<s>` : "the worktree, branch story/<s>";
    case "subject":
      return "subjects/<s>/spec.md only";
    case "none":
      return "nothing";
  }
}

const READ_TOOLS = ["Read", "Glob", "Grep"] as const;

/**
 * The tool policy the grants compile to (SPEC §10.3), which the claude harness maps to its flags. The order of every
 * list is the order SPEC §10.3 writes it in.
 */
export function toolPolicyOf(g: Grants): ToolPolicy {
  const writes = g.write !== "none";
  const bypass = g.exec === "any";
  const ws = workspaceOf(g);
  const reads: FolderWord[] = [];
  if (ws.readsRepoAt === "base") reads.push("snapshot");
  if (g.subject && ws.runner !== "subject-folder") reads.push("subject");
  // the run folder holds the shim and the pid file: never for a run that can write, which gets inputs/ and plugin/
  if (bypass) reads.push("plugin");
  else if (writes) reads.push("inputs", "plugin");
  else if (ws.runner === "snapshot") reads.unshift("run");
  else reads.push("inputs", "plugin");
  const edit = writes ? (["Edit", "Write"] as const) : [];
  // outside bypass a path-limited write is a path rule per glob (the harness resolves the cwd), and a worktree run
  // commits through the two git commands it needs
  const editAllowed = g.paths ? [] : edit;
  const commit = g.write === "worktree" && !bypass ? ["Bash(git add:*)", "Bash(git commit:*)"] : [];
  return {
    restricted: g.config === "isolated",
    mode: bypass ? "bypass" : "default",
    ...(bypass && g.config === "repo" ? {} : { tools: [...READ_TOOLS, ...edit, "Bash", "Skill"] }),
    allow: bypass ? [] : [...READ_TOOLS, ...editAllowed, ...commit, FLAIWHEEL_BASH],
    deny: writes || bypass ? [] : ["Edit", "Write", "NotebookEdit"],
    reads,
    checks: g.exec === "checks",
    ...(g.paths && writes && !bypass ? { writes: g.paths } : {}),
  };
}

/** What a product needs of the grants of the run that makes it. */
export interface GrantNeeds {
  write?: WriteScope;
  repo?: "base" | "head";
  /** The product is a decision about the code: the run must not be able to change the code (I5). */
  vouchesForCode?: boolean;
}

/** Every reason a grant set is unsafe or can't make its product (I2-I5, I7), each one line. Pure. */
export function grantRefusals(g: Grants, needs: GrantNeeds = {}): string[] {
  const out: string[] = [];
  if (g.write !== "none" && g.exec === "checks") out.push("write and the checks: a check would run what the run wrote (I2)");
  if (g.exec === "any" && g.write !== "worktree") out.push("exec any outside its own worktree: no read-only promise holds in bypass (I3)");
  if (g.credentials && !(g.exec === "any" && g.write === "worktree")) out.push("credentials without its own worktree in bypass (I4)");
  if (g.paths && (g.exec === "any" || g.write === "none")) out.push(g.exec === "any" ? "paths in bypass: no path rule holds where everything not denied runs (I3)" : "paths without a write scope");
  if (needs.vouchesForCode && g.write === "worktree") out.push("a decision about the code from a run that can change it (I5)");
  if (needs.write && g.write !== needs.write) out.push(`the product needs write ${needs.write}, the grants give ${g.write} (I7)`);
  if (needs.repo && g.repo !== needs.repo) out.push(`the product needs the repo at ${needs.repo} (I7)`);
  return out;
}

/** A capability module from its declaration: the workspace, tool policy, check command and write scope derived. */
export function capabilityModule(d: CapabilityDecl): CapabilityModule {
  const refused = grantRefusals(d.grants, d.needs);
  if (refused.length > 0) throw new Error(`capability ${d.name}: ${refused.join("; ")}`);
  const ws = workspaceOf(d.grants);
  return { ...d, ...ws, mayChange: mayChangeOf(d.grants), toolPolicy: toolPolicyOf(d.grants), checkCommand: readsRepo(d.grants) };
}

/**
 * A goal's grants: its capability's, changed by the goal's `with: { may }`. Credentials, unless `may` names them, stay
 * only where they are allowed (bypass in its own worktree), so narrowing a builder drops them by itself.
 */
export function mergeGrants(base: Grants, may: Partial<Grants> | undefined): Grants {
  if (!may) return base;
  const g: Grants = { ...base, ...may };
  if (may.credentials === undefined) g.credentials = base.credentials && g.exec === "any" && g.write === "worktree";
  return g;
}

/** The fields of a module its declaration doesn't carry. */
export function declOf(m: CapabilityModule): CapabilityDecl {
  const { runner: _r, readsRepoAt: _b, readOnly: _o, toolPolicy: _t, checkCommand: _c, mayChange: _m, ...decl } = m;
  return decl;
}

const WRITE_RANK: Record<WriteScope, number> = { none: 0, subject: 1, worktree: 1 };
const EXEC_RANK: Record<ExecScope, number> = { inspect: 0, checks: 1, any: 2 };

/**
 * How `after` is looser than `before`, one line per grant (I10: an overlay only narrows). Write scopes other than
 * `none` aren't ordered: moving between them is looser. A path list is narrower only as a subset; no list is every path.
 */
export function grantsLooser(before: Grants, after: Grants): string[] {
  const out: string[] = [];
  if (after.write !== before.write && (WRITE_RANK[after.write] > WRITE_RANK[before.write] || after.write !== "none")) out.push(`write ${before.write} -> ${after.write}`);
  if (EXEC_RANK[after.exec] > EXEC_RANK[before.exec]) out.push(`exec ${before.exec} -> ${after.exec}`);
  if (after.config === "repo" && before.config === "isolated") out.push("config isolated -> repo");
  if (after.credentials && !before.credentials) out.push("credentials");
  if (after.subject && !before.subject) out.push("reads the subject folder");
  if (after.repo !== undefined && after.repo !== before.repo) out.push(`reads the repo at ${after.repo}`);
  if (before.paths && (!after.paths || after.paths.some((p) => !before.paths!.includes(p)))) out.push(`paths ${before.paths.join(", ")} -> ${after.paths?.join(", ") ?? "everything"}`);
  return out;
}
