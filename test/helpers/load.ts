import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BUILTIN_DIR, readBuiltin, readBuiltins } from "../../src/config/read.ts";
import { loadPolicies, type LoadResult } from "../../src/loader/index.ts";
import { copyText, flaiwheelVersion } from "../../src/runtime/policy-copy.ts";

/** The goldens' repo.yaml (GOLDENS setup): scripted `coder`, `reviewer` and `writer`. */
export const REPO = `owner: you
checks: { tests: sh test.sh }
executors:
  coder: { harness: scripted }
  reviewer: { harness: scripted }
  writer: { harness: scripted }
`;

/** A built-in policy file's text, as `policy copy` starts from it (without the header). */
export function builtinText(name: string): string {
  return readFileSync(join(BUILTIN_DIR, `${name}.yaml`), "utf8");
}

export interface PolicyEdit {
  /** Goal lines by name: a flow-map body (`{ run: lint, requires: [code] }`) replaces the goal in place or adds it before `done:`; null removes it. */
  goals?: Record<string, string | null>;
  /** A new `limits:` value, e.g. `{ rework: 1, time: 60m, wait: 3d }`. */
  limits?: string;
  /** A new `starts:` value. */
  starts?: string;
  /** A new `policy:` name. */
  policy?: string;
}

/** A full copy of built-in `name` with some lines changed: how a home writes a policy (SPEC §4.3). */
export function editedCopy(name: string, edit: PolicyEdit = {}): string {
  const lines = builtinText(name).split("\n");
  const out: string[] = [];
  const pending = new Map(Object.entries(edit.goals ?? {}));
  const goalLine = (g: string, body: string) => `  ${`${g}:`.padEnd(15)} ${body}`;
  for (const line of lines) {
    const m = /^ {2}([a-z][a-z0-9-]*):/.exec(line);
    if (m && pending.has(m[1]!)) {
      const body = pending.get(m[1]!)!;
      pending.delete(m[1]!);
      if (body !== null) out.push(goalLine(m[1]!, body));
      continue;
    }
    if (line.startsWith("done:")) for (const [g, body] of pending) if (body !== null) out.push(goalLine(g, body));
    if (line.startsWith("limits:") && edit.limits !== undefined) out.push(`limits: ${edit.limits}`);
    else if (line.startsWith("starts:") && edit.starts !== undefined) out.push(`starts: ${edit.starts}`);
    else if (line.startsWith("policy:") && edit.policy !== undefined) out.push(`policy: ${edit.policy}`);
    else out.push(line);
  }
  return out.join("\n");
}

/** GOLDENS 15's home policy: `policy copy story` (header line included) with a migrations approval that `ready` requires, asked on every story. */
export const HOME_STORY_MIGRATIONS = copyText("story", readBuiltin("story"), flaiwheelVersion())
  .replace(
    "  ready-approved: { ask: $owner, requires: [pr], redo-when: $change }\n",
    `  ready-approved: { ask: $owner, requires: [pr], redo-when: $change }
  migration-approved: { ask: $owner, requires: [code], redo-when: $change, description: "the owner reads the story's database migrations, if any, before the PR is marked ready" }\n`,
  )
  .replace(
    "  ready:          { act: $mark-ready, requires: [ready-approved, up-to-date, comments] }",
    "  ready:              { act: $mark-ready, requires: [ready-approved, up-to-date, comments, migration-approved] }",
  );

export interface LoadOpts {
  builtins?: boolean;
  /** Home policies by file name under `.flaiwheel/policies/`. */
  policies?: Record<string, string>;
  repo?: string;
}

/** Load with the built-ins (unless `builtins: false`) and the goldens' repo.yaml. */
export function load(o: LoadOpts = {}): LoadResult {
  return loadPolicies({
    builtins: o.builtins === false ? [] : readBuiltins(),
    policies: Object.entries(o.policies ?? {}).map(([f, text]) => ({ label: `.flaiwheel/policies/${f}`, text })),
    repo: { label: ".flaiwheel/repo.yaml", text: o.repo ?? REPO },
  });
}

export function codes(r: LoadResult): string[] {
  return r.refusals.map((x) => x.code);
}

export function goalNames(r: LoadResult, policy: string): string[] {
  return graphOf(r, policy).goals.map((g) => g.name);
}

export function graphOf(r: LoadResult, policy: string) {
  const p = r.policies.find((x) => x.name === policy);
  if (!p?.graph) throw new Error(`${policy} has no graph: ${r.refusals.map((x) => x.message).join("; ")}`);
  return p.graph;
}
