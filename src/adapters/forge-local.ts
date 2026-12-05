/**
 * The local forge (SPEC §13 `forge/prs/<n>.json` in the home). A PR records its subject and branch,
 * title and body, its state (`open | merged | closed`), whether it is still a draft, labels, comments
 * with a resolved flag, and the door keys that acted on it (for replay, SPEC §8).
 * Doors open PRs and mark them ready; closing, commenting and resolving are the world's side. Merging is the world's
 * side for a PR into the repo's base, and the merge-into-parent door's for a child's PR into its parent's branch
 * (fan-out experiment), which passes its key.
 */
import { closeSync, existsSync, fsyncSync, openSync, readdirSync, readFileSync, writeSync } from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";
import { ensureDir, homePaths, writeFileAtomic, type HomePaths } from "../util/fs.ts";

export const ForgeComment = z.strictObject({
  id: z.string().regex(/^c[1-9][0-9]*$/),
  text: z.string().min(1),
  resolved: z.boolean(),
});
export type ForgeComment = z.infer<typeof ForgeComment>;

export const ForgePr = z.strictObject({
  number: z.number().int().positive(),
  subject: z.string().min(1),
  branch: z.string().min(1),
  base: z.string().min(1),
  title: z.string().min(1),
  body: z.string(),
  state: z.enum(["open", "merged", "closed"]),
  draft: z.boolean(),
  labels: z.array(z.string().min(1)),
  comments: z.array(ForgeComment),
  keys: z.array(z.string().min(1)),
});
export type ForgePr = z.infer<typeof ForgePr>;

export interface NewPr {
  subject: string;
  branch: string;
  base: string;
  title: string;
  body: string;
  /** The door key that opens it. */
  key: string;
}

const FILE_RE = /^([1-9][0-9]*)\.json$/;

export class LocalForge {
  readonly paths: HomePaths;
  constructor(home: string) {
    this.paths = homePaths(home);
  }

  private get dir(): string {
    return dirname(this.paths.forgePr(1));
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
    const p = this.paths.forgePr(n);
    return existsSync(p) ? ForgePr.parse(JSON.parse(readFileSync(p, "utf8"))) : undefined;
  }

  get(n: number): ForgePr {
    const pr = this.read(n);
    if (!pr) throw new Error(`no PR #${n} in the local forge`);
    return pr;
  }

  /** The subject's PR: the latest one not closed, else the latest. */
  forSubject(subject: string): ForgePr | undefined {
    const mine = this.list().filter((p) => p.subject === subject);
    return mine.filter((p) => p.state !== "closed").at(-1) ?? mine.at(-1);
  }

  /** The PR a door key acted on. */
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
        fd = openSync(this.paths.forgePr(n), "wx");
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
    writeFileAtomic(this.paths.forgePr(n), `${JSON.stringify(next, null, 2)}\n`);
    return next;
  }

  /** Record that a door key acted on the PR (before its effect, so a replay can tell its own work). */
  addKey(n: number, key: string): ForgePr {
    return this.update(n, (p) => (p.keys.includes(key) ? p : { ...p, keys: [...p.keys, key] }));
  }

  markReady(n: number, key?: string): ForgePr {
    return this.update(n, (p) => ({ ...p, draft: false, keys: key && !p.keys.includes(key) ? [...p.keys, key] : p.keys }));
  }

  addLabel(n: number, label: string): ForgePr {
    return this.update(n, (p) => (p.labels.includes(label) ? p : { ...p, labels: [...p.labels, label] }));
  }

  // The world's side (tests and `flaiwheel world …`)

  /** Mark the PR merged; a door passes its key (merge-into-parent), recorded like the other doors' keys. */
  merge(n: number, key?: string): ForgePr {
    return this.update(n, (p) => {
      if (p.state !== "open") throw new Error(`PR #${n} is ${p.state}`);
      return { ...p, state: "merged", keys: key && !p.keys.includes(key) ? [...p.keys, key] : p.keys };
    });
  }

  close(n: number): ForgePr {
    return this.update(n, (p) => ({ ...p, state: p.state === "merged" ? "merged" : "closed" }));
  }

  /** Add a comment; returns its id (`c1`, `c2`, … per PR). */
  comment(n: number, text: string): ForgeComment {
    let made: ForgeComment | undefined;
    this.update(n, (p) => {
      made = { id: `c${p.comments.length + 1}`, text, resolved: false };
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
}
