/**
 * `waiting.md` in the home (SPEC §12 step 5), rewritten at the end of every tick: every open wait for the owner,
 * open question and escalation, newest first, each with the command that answers it; then the waits on the world
 * (not the waits on flaiwheel's own subjects, fanout-goals §4.6); then the issues skipped as malformed. Empty when nothing waits.
 */
import { goalStates, openEscalation, readHistory, waitsOnSubjects, type History } from "../kernel/index.ts";
import { readJournal } from "../journal/index.ts";
import type { Entry } from "../schema/index.ts";
import { writeFileAtomic } from "../util/fs.ts";
import type { IssueListing } from "../vocab/triggers/issue.io.ts";
import { knownSubjects, type Runtime } from "./repo.ts";
import { versionsText } from "./summary.ts";

interface Item {
  at: number;
  seq: number;
  text: string;
}

/** The latest run that ended waiting after asking, with no answer since: its question is open. */
export function openQuestion(h: History): { run: string; question: string; seq: number; at: string } | undefined {
  for (let i = h.runs.length - 1; i >= 0; i--) {
    const r = h.runs[i]!;
    if (r.end?.kind !== "ended" || r.end.status !== "waiting" || !r.question) continue;
    const endSeq = r.end.seq;
    if (h.answered.some((a) => a.seq > endSeq)) return undefined;
    return { run: r.run, question: r.question.data.question, seq: r.question.seq, at: r.question.at };
  }
  return undefined;
}

export function waitingItems(subject: string, entries: readonly Entry[]): { owner: Item[]; world: Item[] } {
  const owner: Item[] = [];
  const world: Item[] = [];
  const h = readHistory(entries);
  const graph = h.pinned;
  if (!graph || h.closed) return { owner, world };
  const esc = openEscalation(h);
  if (esc) {
    owner.push({ at: Date.parse(esc.at), seq: esc.seq, text: `${subject} escalation: ${esc.data.reason} -> flaiwheel approve|reject ${subject} escalation` });
  }
  const q = openQuestion(h);
  if (q) owner.push({ at: Date.parse(q.at), seq: q.seq, text: `${subject} question from ${q.run}: ${JSON.stringify(q.question)} -> flaiwheel answer ${subject} <text>` });
  const goals = new Map(graph.goals.map((g) => [g.name, g]));
  for (const [name, s] of goalStates(entries, graph)) {
    if (s.producing?.kind !== "wait") continue;
    // a wait on flaiwheel's own subjects (a sibling, the children) is no wait on the world: nobody outside acts on it
    const goal = goals.get(name);
    if (s.producing.who === "world" && goal && waitsOnSubjects(goal)) continue;
    const w = h.waiting.get(name)?.at(-1);
    const v = w ? versionsText(entries, graph, name, w.data.versions) : "";
    const item = { at: Date.parse(s.producing.at), seq: s.producing.seq, text: `${subject} ${name}${v ? ` · ${v}` : ""}` };
    if (s.producing.who === "owner") owner.push({ ...item, text: `${item.text} -> flaiwheel approve ${subject} ${name}` });
    else world.push(item);
  }
  return { owner, world };
}

export function renderWaiting(rt: Runtime, skipped: IssueListing[]): string {
  const owner: Item[] = [];
  const world: Item[] = [];
  for (const subject of knownSubjects(rt.paths)) {
    const items = waitingItems(subject, readJournal(rt.paths, subject));
    owner.push(...items.owner);
    world.push(...items.world);
  }
  const newest = (a: Item, b: Item) => b.at - a.at || b.seq - a.seq;
  const out: string[] = [];
  if (owner.length > 0) out.push("# Waiting for you", "", ...owner.sort(newest).map((i) => `- ${i.text}`), "");
  if (world.length > 0) out.push("# Waiting on the world", "", ...world.sort(newest).map((i) => `- ${i.text}`), "");
  const bad = skipped.filter((l): l is Extract<IssueListing, { ok: false }> => !l.ok);
  if (bad.length > 0) out.push("# Skipped issues (malformed)", "", ...bad.map((l) => `- issue #${l.number} (${l.file}): ${l.error}`), "");
  return out.join("\n");
}

export function writeWaiting(rt: Runtime, skipped: IssueListing[]): void {
  writeFileAtomic(rt.paths.waiting, renderWaiting(rt, skipped));
}
