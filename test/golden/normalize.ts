/**
 * Normalisation of golden output (SPEC §15): ids become names by kind, in order of first appearance across the
 * scenario's outputs (in the order they were printed): trees `T1, T2, …`, diffs `D1, …`, text hashes `H1, …`,
 * commits `C1, …`. The base `main` the scenario starts from is `C0`, its tree `T0` (GOLDENS.md setup). Temp paths
 * become `<tmp>`. Subject and run ids, a child's `issue-<n>-<slice>` too, are kept as they are.
 *
 * Kinds: a 64-hex word is a text hash; a 40-hex word is whatever git says it is in the scenario's repo or remote
 * (commit, tree), else a diff id (a patch id is no object). A shorter hex word (7 to 39 characters) is renamed only
 * when it is the prefix of a full id seen in the same output. One Normalizer serves all files of a scenario, so one
 * id has one name everywhere.
 */
import { gitRaw } from "../../src/util/git.ts";

const FULL = /\b(?:[0-9a-f]{64}|[0-9a-f]{40})\b/g;
/** A short hex word, not the slice part of a child subject or run id (`issue-1-deadbeef`, `issue-1-deadbeef-r2`). */
const SHORT = /(?<!issue-[0-9]+-)\b[0-9a-f]{7,39}\b/g;

export class Normalizer {
  private readonly names = new Map<string, string>();
  private readonly counters: Record<string, number> = { C: 0, T: 0, D: 0, H: 0 };
  private readonly paths: string[];

  /**
   * `gitDirs`: repositories whose objects classify a 40-hex id (the repo, the bare remote);
   * `reserved`: ids with fixed names (`{ <base sha>: "C0", <base tree>: "T0" }`); `tmpPaths`: replaced by `<tmp>`.
   */
  constructor(
    private readonly gitDirs: string[],
    reserved: Record<string, string>,
    tmpPaths: string[],
  ) {
    for (const [id, name] of Object.entries(reserved)) this.names.set(id, name);
    this.paths = [...new Set(tmpPaths.filter((p) => p.length > 1))].sort((a, b) => b.length - a.length);
  }

  private kindOf(id: string): string {
    if (id.length === 64) return "H";
    for (const cwd of this.gitDirs) {
      const r = gitRaw(["cat-file", "-t", id], { cwd });
      if (r.code === 0) {
        const t = r.stdout.trim();
        if (t === "commit") return "C";
        if (t === "tree") return "T";
      }
    }
    return "D";
  }

  private nameOf(id: string): string {
    let n = this.names.get(id);
    if (!n) {
      const kind = this.kindOf(id);
      this.counters[kind] = (this.counters[kind] ?? 0) + 1;
      n = `${kind}${this.counters[kind]}`;
      this.names.set(id, n);
    }
    return n;
  }

  private stripPaths(text: string): string {
    let out = text;
    for (const p of this.paths) out = out.split(p).join("<tmp>");
    return out;
  }

  /** Normalise one text. Call in the order the texts were printed: first appearance decides the numbers. */
  text(raw: string): string {
    const text = this.stripPaths(raw);
    const fulls = text.match(FULL) ?? [];
    const out = text.replace(FULL, (m) => this.nameOf(m));
    return out.replace(SHORT, (m) => {
      const full = fulls.find((f) => f.startsWith(m)) ?? [...this.names.keys()].find((f) => f.length >= 40 && f.startsWith(m));
      return full ? this.nameOf(full) : m;
    });
  }

  /** The name table, for the actual-output dump. */
  table(): Record<string, string> {
    return Object.fromEntries(this.names);
  }
}
