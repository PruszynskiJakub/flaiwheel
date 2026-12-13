/**
 * `policy copy <name> [--as <new>]` and the drift warning of `policy check` (SPEC §4.3, §11). A home changes a built-in
 * by copying it whole into `.flaiwheel/policies/`; the copy's first line names the built-in and its hash, so `policy
 * check` can say when the built-in changed since, and show the difference. Nothing changes behind the home's back.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BUILTIN_ORDER, isBuiltin, policiesDir, readBuiltin, readHomePolicies } from "../config/read.ts";
import { COPY_HEADER_RE } from "../loader/load.ts";
import type { Warning } from "../loader/types.ts";
import { NAME_RE } from "../schema/index.ts";
import { sha256 } from "../util/hash.ts";
import { unifiedDiff } from "../util/text-diff.ts";
import type { CommandResult } from "./owner.ts";

export { COPY_HEADER_RE } from "../loader/load.ts";

/** The flaiwheel version, from its package.json. */
export function flaiwheelVersion(): string {
  const pkg = JSON.parse(readFileSync(join(import.meta.dir, "..", "..", "package.json"), "utf8")) as { version?: string };
  return pkg.version ?? "unknown";
}

/** The first 12 hex of the sha256 of a built-in file's bytes. */
export function builtinHash(bytes: Uint8Array): string {
  return sha256(bytes).slice(0, 12);
}

/** The text `policy copy` writes: the header, then the built-in with `policy:` renamed for `--as`. */
export function copyText(name: string, bytes: Uint8Array, version: string, as?: string): string {
  let text = Buffer.from(bytes).toString("utf8");
  if (as !== undefined && as !== name) text = text.replace(new RegExp(`^policy: ${name}[ \\t]*$`, "m"), `policy: ${as}`);
  return `# from flaiwheel ${version} built-in ${name} sha256:${builtinHash(bytes)}\n${text}`;
}

/** Write `.flaiwheel/policies/<as or name>.yaml` from built-in `name`. Refused (exit 3) for no such built-in or an existing file. */
export function policyCopy(home: string, name: string, as?: string): CommandResult {
  if (as !== undefined && !NAME_RE.test(as)) return { code: 2, out: [], err: [`policy copy: --as ${as} is not a lower-case kebab name`] };
  if (!isBuiltin(name)) return { code: 3, out: [], err: [`refused: ${name} is not a built-in policy (built-ins: ${[...BUILTIN_ORDER].sort().join(", ")})`] };
  const target = as ?? name;
  const rel = `.flaiwheel/policies/${target}.yaml`;
  const file = join(policiesDir(home), `${target}.yaml`);
  if (existsSync(file)) return { code: 3, out: [], err: [`refused: ${rel} exists`] };
  mkdirSync(policiesDir(home), { recursive: true });
  const version = flaiwheelVersion();
  writeFileSync(file, copyText(name, readBuiltin(name), version, as));
  return { code: 0, out: [`wrote ${rel} (built-in ${name}, flaiwheel ${version})`] };
}

/**
 * The `builtin-changed` warnings: each home file whose first line is a copy header whose hash no longer matches its
 * built-in, with the unified diff of the current built-in against the copy (its header left out).
 */
export function builtinDrift(home: string): Warning[] {
  const out: Warning[] = [];
  for (const f of readHomePolicies(home)) {
    const [first, ...rest] = f.text.split("\n");
    const m = COPY_HEADER_RE.exec(first ?? "");
    if (!m) continue;
    const name = m[2]!;
    if (!isBuiltin(name)) continue;
    const bytes = readBuiltin(name);
    if (builtinHash(bytes) === m[3]) continue;
    // the built-in's `policy:` renamed as in the copy (`--as`), so the diff shows only what changed
    const copyName = /^policy:[ \t]*([a-z][a-z0-9-]*)[ \t]*$/m.exec(rest.join("\n"))?.[1];
    const current = copyText(name, bytes, "", copyName).split("\n").slice(1).join("\n");
    out.push({
      code: "builtin-changed",
      file: f.label,
      message: `${f.label}: built-in ${name} changed since this copy`,
      detail: unifiedDiff(current, rest.join("\n"), { from: `built-in ${name} (flaiwheel ${flaiwheelVersion()})`, to: f.label }),
    });
  }
  return out;
}
