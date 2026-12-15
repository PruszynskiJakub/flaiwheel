/**
 * The local forge (SPEC §13 `forge/prs/<n>.json` in the state). A PR records its issue and branch, title and body,
 * its state (`open | merged | closed`), whether it is still a draft, labels, comments (each with its author and a
 * resolved flag), and the action keys that acted on it (for replay, SPEC §8). Actions open PRs, set their body, mark
 * them ready and return them to draft; merging, closing, commenting, resolving and CI results (`ci`, by head commit,
 * ruling C8) are the world's side.
 */
import { closeSync, existsSync, fsyncSync, openSync, readdirSync, readFileSync, writeSync } from "node:fs";
import { join } from "node:path";
import { ensureDir, statePaths, writeFileAtomic, type StatePaths } from "../util/fs.ts";
import { ForgeCiRun, ForgeComment, ForgePr, type Forge, type NewPr } from "./forge.ts";

export { ForgeCiRun, ForgeComment, ForgePr, type NewPr };

const FILE_RE = /^([1-9][0-9]*)\.json$/;

export class LocalForge implements Forge {
  readonly paths: StatePaths;
  /** `state`: the state folder (SPEC §13). */
  constructor(state: string) {
    this.paths = statePaths(state);
  }

  private get dir(): string {
    return this.paths.forgePrs;
  }

  private prFile(n: number): string {
    return join(this.dir, `${n}.json`);
  }

  private numbers(): number[] {
    if (!existsSync(this.dir)) return [];
    return readdirSync(this.dir)
      .map((f) => FILE_RE.exec(f))
      .filter((m): m is RegExpExecArray => m !== null)
      .map((m) => Number(m[1]))
      .sort((a, b) => a - b);
  }

  list(): ForgePr[] {
    return this.numbers().map((n) => this.get(n));
  }

  read(n: number): ForgePr | undefined {
    const p = this.prFile(n);
    return existsSync(p) ? ForgePr.parse(JSON.parse(readFileSync(p, "utf8"))) : undefined;
  }

  get(n: number): ForgePr {
    const pr = this.read(n);
    if (!pr) throw new Error(`no PR #${n} in the local forge`);
    return pr;
  }

  /** The issue's PR: the latest one not closed, else the latest. */
  forIssue(issue: string): ForgePr | undefined {
    const mine = this.list().filter((p) => p.issue === issue);
    return mine.filter((p) => p.state !== "closed").at(-1) ?? mine.at(-1);
  }

  /** The PR an action key acted on. */
  byKey(key: string): ForgePr | undefined {
    return this.list().find((p) => p.keys.includes(key));
  }

  /** Open a draft PR under the next free number, claimed with O_EXCL so two writers never share one. */
  open(input: NewPr): ForgePr {
    ensureDir(this.dir);
    for (let n = (this.numbers().at(-1) ?? 0) + 1; ; n++) {
      const { key, ...rest } = input;
      const pr = ForgePr.parse({ number: n, ...rest, state: "open", draft: true, labels: [], comments: [], keys: [key] });
      let fd: number;
      try {
        fd = openSync(this.prFile(n), "wx");
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "EEXIST") continue;
        throw err;
      }
      try {
        writeSync(fd, `${JSON.stringify(pr, null, 2)}\n`);
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      return pr;
    }
  }

  private update(n: number, change: (pr: ForgePr) => ForgePr): ForgePr {
    const next = ForgePr.parse(change(this.get(n)));
    writeFileAtomic(this.prFile(n), `${JSON.stringify(next, null, 2)}\n`);
    return next;
  }

  /** Record that an action key acted on the PR (before its effect, so a replay can tell its own work). */
  addKey(n: number, key: string): ForgePr {
    return this.update(n, (p) => (p.keys.includes(key) ? p : { ...p, keys: [...p.keys, key] }));
  }

  setBody(n: number, body: string): ForgePr {
    return this.update(n, (p) => (p.body === body ? p : { ...p, body }));
  }

  markReady(n: number, key?: string): ForgePr {
    return this.update(n, (p) => ({ ...p, draft: false, keys: key && !p.keys.includes(key) ? [...p.keys, key] : p.keys }));
  }

  markDraft(n: number, key?: string): ForgePr {
    return this.update(n, (p) => ({ ...p, draft: true, keys: key && !p.keys.includes(key) ? [...p.keys, key] : p.keys }));
  }

  addLabel(n: number, label: string): ForgePr {
    return this.update(n, (p) => (p.labels.includes(label) ? p : { ...p, labels: [...p.labels, label] }));
  }

  // The world's side (tests and `flaiwheel world …`)

  /** Mark the PR merged. */
  merge(n: number): ForgePr {
    return this.update(n, (p) => {
      if (p.state !== "open") throw new Error(`PR #${n} is ${p.state}`);
      return { ...p, state: "merged" };
    });
  }

  close(n: number): ForgePr {
    return this.update(n, (p) => ({ ...p, state: p.state === "merged" ? "merged" : "closed" }));
  }

  /** Add a comment by `author` (default `someone`); returns it with its id (`c1`, `c2`, … per PR). */
  comment(n: number, text: string, author = "someone"): ForgeComment {
    let made: ForgeComment | undefined;
    this.update(n, (p) => {
      made = { id: `c${p.comments.length + 1}`, author, text, resolved: false };
      return { ...p, comments: [...p.comments, made] };
    });
    return made!;
  }

  resolve(n: number, id: string): ForgePr {
    return this.update(n, (p) => {
      if (!p.comments.some((c) => c.id === id)) throw new Error(`PR #${n} has no comment ${id}`);
      return { ...p, comments: p.comments.map((c) => (c.id === id ? { ...c, resolved: true } : c)) };
    });
  }

  /** Record a CI result (`world ci`), replacing any result of the same name at the same head. */
  recordCi(n: number, run: ForgeCiRun): ForgePr {
    return this.update(n, (p) => {
      const kept = (p.ci ?? []).filter((r) => !(r.head === run.head && r.name === run.name));
      return { ...p, ci: [...kept, ForgeCiRun.parse(run)] };
    });
  }

  ci(n: number): ForgeCiRun[] {
    return this.read(n)?.ci ?? [];
  }

  /** The local forge keeps no PR head: a PR's head is its branch on the remote. */
  ciHead(_n: number): string | undefined {
    return undefined;
  }

  /** The local forge keeps no CI logs. */
  ciLog(_n: number, _run: ForgeCiRun): string | undefined {
    return undefined;
  }
}
