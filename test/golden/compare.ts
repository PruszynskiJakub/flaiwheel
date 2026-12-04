/**
 * Comparing a golden's expected file (written by hand from GOLDENS.md) with the program's normalised output.
 *
 * Expected files may leave things out the way GOLDENS.md does, with `…`:
 * - a line that is only `…` after a prefix of spaces and `|` (`…`, `  |   …`), or that starts with `…` followed by
 *   two spaces and a comment (`…  then as story-happy from issue-1:14`), stands for zero or more actual lines; with a
 *   `|` in its prefix it only stands for agent-output lines (those starting `  |`);
 * - a `…` inside a line stands for any text within that line (`tests passed at T1 (…)`).
 *
 * The comparison aligns expected and actual lines with the fewest unmatched lines and reports the unmatched ones as
 * a unified diff: `-` a paper line the program didn't print, `+` a program line the paper doesn't have. A paper
 * command line (`$ …`, a block's first line) is an anchor: leaving one unmatched costs more than any number of other
 * lines, so a `…` never swallows the program's copy of a command the paper shows (with the paper's lines after it),
 * and the diff names the lines that really differ instead of the ones a long gap happened to cover.
 */

export interface DiffLine {
  op: " " | "-" | "+";
  text: string;
}

interface Pattern {
  /** stands for zero or more lines */
  gap: boolean;
  /** for a gap: actual lines it may stand for must start with this ("" = any) */
  gapPrefix: string;
  /** for a line: the literal, or a regexp when it holds `…` */
  test: (line: string) => boolean;
}

const ELLIPSIS = "…";
/** The cost of leaving a paper command line unmatched (every other unmatched line costs 1). */
const ANCHOR = 100_000;

const isCommand = (line: string) => line.startsWith("$ ");

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function parsePattern(line: string): Pattern {
  const gap = /^([ |]*)…(?: {2}.*)?$/.exec(line);
  if (gap) {
    const prefix = gap[1]!;
    return { gap: true, gapPrefix: prefix.includes("|") ? "  |" : "", test: () => false };
  }
  if (line.includes(ELLIPSIS)) {
    const re = new RegExp(`^${line.split(ELLIPSIS).map(escapeRe).join(".*")}$`);
    return { gap: false, gapPrefix: "", test: (l) => re.test(l) };
  }
  return { gap: false, gapPrefix: "", test: (l) => l === line };
}

/** Split a file's text into lines; a final newline doesn't make an empty last line. */
export function toLines(text: string): string[] {
  if (text === "") return [];
  return text.replace(/\n$/, "").split("\n");
}

/** Align expected (with `…`) and actual lines; the edit script with the fewest unmatched lines. */
export function alignLines(expected: string[], actual: string[]): DiffLine[] {
  const pats = expected.map(parsePattern);
  const missCost = expected.map((l) => (isCommand(l) ? ANCHOR : 1));
  const E = expected.length;
  const A = actual.length;
  const W = A + 1;
  // cost[i][j]: fewest unmatched lines (a paper command line counting ANCHOR) aligning expected[i..] with actual[j..]
  const cost = new Float64Array((E + 1) * W);
  for (let j = A; j >= 0; j--) cost[E * W + j] = A - j;
  for (let i = E - 1; i >= 0; i--) {
    const p = pats[i]!;
    for (let j = A; j >= 0; j--) {
      let best: number;
      if (p.gap) {
        best = cost[(i + 1) * W + j]!;
        if (j < A && actual[j]!.startsWith(p.gapPrefix)) best = Math.min(best, cost[i * W + j + 1]!);
        if (j < A) best = Math.min(best, 1 + cost[i * W + j + 1]!);
      } else {
        best = missCost[i]! + cost[(i + 1) * W + j]!;
        if (j < A) {
          best = Math.min(best, 1 + cost[i * W + j + 1]!);
          if (p.test(actual[j]!)) best = Math.min(best, cost[(i + 1) * W + j + 1]!);
        }
      }
      cost[i * W + j] = best;
    }
  }
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < E || j < A) {
    const here = cost[i * W + j]!;
    if (i < E) {
      const p = pats[i]!;
      if (p.gap) {
        if (j < A && actual[j]!.startsWith(p.gapPrefix) && cost[i * W + j + 1] === here) {
          out.push({ op: " ", text: actual[j]! });
          j++;
          continue;
        }
        if (cost[(i + 1) * W + j] === here) {
          i++;
          continue;
        }
      } else if (j < A && p.test(actual[j]!) && cost[(i + 1) * W + j + 1] === here) {
        out.push({ op: " ", text: actual[j]! });
        i++;
        j++;
        continue;
      }
      if (!p.gap && cost[(i + 1) * W + j]! + missCost[i]! === here) {
        out.push({ op: "-", text: expected[i]! });
        i++;
        continue;
      }
    }
    // an actual line the paper doesn't have
    out.push({ op: "+", text: actual[j]! });
    j++;
  }
  return out;
}

/** A unified diff of the unmatched lines with `context` lines around each hunk; "" when everything matched. */
export function unifiedDiff(file: string, diff: DiffLine[], context = 3): string {
  if (!diff.some((d) => d.op !== " ")) return "";
  const keep = new Set<number>();
  diff.forEach((d, k) => {
    if (d.op === " ") return;
    for (let c = Math.max(0, k - context); c <= Math.min(diff.length - 1, k + context); c++) keep.add(c);
  });
  const lines = [`--- ${file} (expected, from GOLDENS.md)`, `+++ ${file} (actual)`];
  let last = -2;
  diff.forEach((d, k) => {
    if (!keep.has(k)) return;
    if (k !== last + 1) lines.push("@@");
    lines.push(`${d.op}${d.text}`);
    last = k;
  });
  return `${lines.join("\n")}\n`;
}

export interface KnownDifference {
  file: string;
  op: "-" | "+";
  text: string;
}

/**
 * Parse a scenario's `known-differences.md`: under a `## <file>` heading, each line `` - `<paper line>` `` or
 * `` + `<program line>` `` (the text between the first and the last backtick) is one tolerated difference. Every
 * other line is prose (the verdict) and ignored.
 */
export function parseKnownDifferences(text: string): KnownDifference[] {
  const out: KnownDifference[] = [];
  let file: string | undefined;
  for (const line of text.split("\n")) {
    const h = /^## (\S+)\s*$/.exec(line);
    if (h) {
      file = h[1];
      continue;
    }
    const m = /^([-+]) `(.*)`\s*$/.exec(line);
    if (m && file) out.push({ file, op: m[1] as "-" | "+", text: m[2]! });
  }
  return out;
}

export interface FileVerdict {
  file: string;
  diff: string;
  /** differences listed in known-differences.md and found */
  tolerated: KnownDifference[];
  /** differences found and not listed */
  unexpected: KnownDifference[];
  /** listed and not found (the known difference is gone: drop it from the file) */
  missing: KnownDifference[];
}

/** Compare one file, tolerating exactly the listed differences (as a multiset). */
export function compareFile(file: string, expected: string, actual: string, known: KnownDifference[]): FileVerdict {
  const diff = alignLines(toLines(expected), toLines(actual));
  const found: KnownDifference[] = diff.filter((d) => d.op !== " ").map((d) => ({ file, op: d.op as "-" | "+", text: d.text }));
  const listed = known.filter((k) => k.file === file);
  const pool = [...listed];
  const tolerated: KnownDifference[] = [];
  const unexpected: KnownDifference[] = [];
  for (const f of found) {
    const k = pool.findIndex((p) => p.op === f.op && p.text === f.text);
    if (k >= 0) {
      tolerated.push(f);
      pool.splice(k, 1);
    } else unexpected.push(f);
  }
  return { file, diff: unifiedDiff(file, diff), tolerated, unexpected, missing: pool };
}
