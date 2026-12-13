/** A line-based unified diff (`diff -u` shape) of two texts. Pure; small inputs only (policy files). */

type Op = { k: " " | "-" | "+"; line: string; a: number; b: number };

function splitLines(text: string): string[] {
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

/** The edit script by a longest common subsequence table. */
function ops(a: readonly string[], b: readonly string[]): Op[] {
  const n = a.length;
  const m = b.length;
  const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) lcs[i]![j] = a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
  }
  const out: Op[] = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) out.push({ k: " ", line: a[i]!, a: i++, b: j++ });
    else if (i < n && (j === m || lcs[i + 1]![j]! >= lcs[i]![j + 1]!)) out.push({ k: "-", line: a[i]!, a: i++, b: j });
    else out.push({ k: "+", line: b[j]!, a: i, b: j++ });
  }
  return out;
}

function range(start: number, count: number): string {
  return count === 1 ? `${start}` : `${start},${count}`;
}

/** The unified diff of `from` → `to` with `context` lines around each change; empty when they are equal. */
export function unifiedDiff(from: string, to: string, labels: { from: string; to: string }, context = 3): string[] {
  const all = ops(splitLines(from), splitLines(to));
  const changed = all.map((o, i) => (o.k !== " " ? i : -1)).filter((i) => i >= 0);
  if (changed.length === 0) return [];
  const out = [`--- ${labels.from}`, `+++ ${labels.to}`];
  let h = 0;
  while (h < changed.length) {
    const start = Math.max(0, changed[h]! - context);
    let end = Math.min(all.length, changed[h]! + context + 1);
    while (h + 1 < changed.length && changed[h + 1]! - context <= end) {
      h++;
      end = Math.min(all.length, changed[h]! + context + 1);
    }
    h++;
    const hunk = all.slice(start, end);
    const aCount = hunk.filter((o) => o.k !== "+").length;
    const bCount = hunk.filter((o) => o.k !== "-").length;
    const aStart = aCount === 0 ? hunk[0]!.a : hunk[0]!.a + 1;
    const bStart = bCount === 0 ? hunk[0]!.b : hunk[0]!.b + 1;
    out.push(`@@ -${range(aStart, aCount)} +${range(bStart, bCount)} @@`);
    for (const o of hunk) out.push(`${o.k}${o.line}`);
  }
  return out;
}
