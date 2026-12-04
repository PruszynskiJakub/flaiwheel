/**
 * The wall (SPEC §8.1), pure half: scan texts for forbidden terms, case-insensitively, once per term and file.
 * The texts are each changed file's path and added lines, plus the PR title and body.
 */

/** A text the wall looks at, named by where it came from: a file path, `PR title` or `PR body`. */
export interface WallSource {
  file: string;
  text: string;
}

export interface WallHit {
  term: string;
  file: string;
}

/** Every (term, file) pair where a term occurs, in source order, then term order. */
export function scanWall(terms: readonly string[], sources: readonly WallSource[]): WallHit[] {
  const hits: WallHit[] = [];
  for (const src of sources) {
    const text = src.text.toLowerCase();
    for (const term of terms) {
      if (term === "" || !text.includes(term.toLowerCase())) continue;
      if (hits.some((h) => h.term === term && h.file === src.file)) continue;
      hits.push({ term, file: src.file });
    }
  }
  return hits;
}

/** `wall: "<term>" in <file>`, one per hit, joined by `; `. */
export function describeWall(hits: readonly WallHit[]): string {
  return hits.map((h) => `wall: "${h.term}" in ${h.file}`).join("; ");
}

/**
 * One source per file of a unified diff taken with `--no-renames`: the file's new path plus its added lines.
 * Removed and context lines are not scanned (taking a term out must be allowed); a deleted file is not scanned.
 * Headers are read only before a file's first `@@`, so an added line that starts with `++ ` is content.
 */
export function diffSources(diff: string): WallSource[] {
  const out: WallSource[] = [];
  let cur: WallSource | undefined;
  let inHunk = false;
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) {
      cur = undefined;
      inHunk = false;
    } else if (inHunk) {
      if (cur && line.startsWith("+")) cur.text += `${line.slice(1)}\n`;
    } else if (line.startsWith("@@")) {
      inHunk = true;
    } else if (line.startsWith("+++ ")) {
      const p = line.slice(4);
      if (p !== "/dev/null") {
        cur = { file: p.replace(/^b\//, ""), text: "" };
        out.push(cur);
      }
    }
  }
  return out;
}

/** Add a source for each path not yet scanned (binaries, mode-only changes), and the path itself to every source. */
export function withPaths(sources: WallSource[], paths: readonly string[]): WallSource[] {
  const byFile = new Map(sources.map((s) => [s.file, s]));
  const out = sources.map((s) => ({ file: s.file, text: `${s.file}\n${s.text}` }));
  for (const p of paths) if (!byFile.has(p)) out.push({ file: p, text: `${p}\n` });
  return out;
}
