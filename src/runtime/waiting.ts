/**
 * `waiting.md` in the state (SPEC §12 step 6), rewritten at the end of every tick: every open wait for the owner,
 * open question and escalation, newest first, each with the command that answers it; then the waits on the world;
 * then the issues skipped as malformed. Empty when nothing waits.
 */
import { goalStates, issuePhase, openEscalation, openQuestions, readHistory, type History } from "../kernel/index.ts";
import { readJournal } from "../journal/index.ts";
import type { Entry } from "../schema/index.ts";
import { writeFileAtomic } from "../util/fs.ts";
import type { IssueListing } from "../vocab/starts/issue.io.ts";
import { knownIssues, type Runtime } from "./repo.ts";
import { versionsText } from "./summary.ts";

interface Item {
  at: number;
  seq: number;
  text: string;
}

/** The newest open question: the one the next `flaiwheel answer` answers (kernel `questions`). */
export function openQuestion(h: History): { run: string; question: string; seq: number; at: string } | undefined {
  const q = openQuestions(h)[0];
  return q && { run: q.run.run, question: q.asked.data.question, seq: q.asked.seq, at: q.asked.at };
}

export function waitingItems(issue: string, entries: readonly Entry[]): { owner: Item[]; world: Item[] } {
  const owner: Item[] = [];
  const world: Item[] = [];
  const h = readHistory(entries);
  const graph = h.pinned;
  if (!graph || issuePhase(h) !== "open") return { owner, world };
  const esc = openEscalation(h);
  if (esc) {
    owner.push({ at: Date.parse(esc.at), seq: esc.seq, text: `${issue} escalation: ${esc.data.reason} -> flaiwheel approve|reject ${issue} escalation` });
  }
  // every open question; `answer` answers the newest first
  for (const q of openQuestions(h)) {
    owner.push({ at: Date.parse(q.asked.at), seq: q.asked.seq, text: `${issue} question from ${q.run.run}: ${JSON.stringify(q.asked.data.question)} -> flaiwheel answer ${issue} <text>` });
  }
  for (const [name, s] of goalStates(entries, graph)) {
    if (s.producing?.kind !== "wait") continue;
    const w = h.waiting.get(name)?.at(-1);
    const v = w ? versionsText(entries, graph, name, w.data.versions) : "";
    const item = { at: Date.parse(s.producing.at), seq: s.producing.seq, text: `${issue} ${name}${v ? ` · ${v}` : ""}` };
    if (s.producing.who === "owner") owner.push({ ...item, text: `${item.text} -> flaiwheel approve ${issue} ${name}` });
    else world.push(item);
  }
  return { owner, world };
}

export function renderWaiting(rt: Runtime, skipped: IssueListing[]): string {
  const owner: Item[] = [];
  const world: Item[] = [];
  for (const issue of knownIssues(rt.paths)) {
    const items = waitingItems(issue, readJournal(rt.paths, issue));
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
