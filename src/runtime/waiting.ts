/**
 * `waiting.md` in the state (SPEC §12 step 6), rewritten at the end of every tick: every open wait for the owner,
 * open question and escalation, and policy label to fix, newest first, each with the command that answers it; then
 * the waits on the world; then the issues skipped as malformed. Empty when nothing waits. An idle issue waits for
 * nobody, but for a policy label to fix.
 */
import {
  finishedPolicy,
  goalStates,
  isIdle,
  issuePhase,
  latestObserved,
  OBSERVED,
  openEscalation,
  openFindings,
  openQuestions,
  readHistory,
  type GoalState,
  type History,
} from "../kernel/index.ts";
import { readJournal } from "../journal/index.ts";
import type { Entry } from "../schema/index.ts";
import { writeFileAtomic } from "../util/fs.ts";
import { observedLookup, type IssueListing } from "./world-reads.ts";
import { knownIssues, type Runtime } from "./repo.ts";
import { versionsText } from "./summary.ts";

export interface Item {
  at: number;
  seq: number;
  text: string;
}

/** The newest open question: the one the next `flaiwheel answer` answers (kernel `questions`). */
export function openQuestion(h: History): { run: string; question: string; seq: number; at: string } | undefined {
  const q = openQuestions(h)[0];
  return q && { run: q.run.run, question: q.asked.data.question, seq: q.asked.seq, at: q.asked.at };
}

/** Whether an `approve` goal waits for the owner: then the open notes are named beside it (issue #7). */
export function ownerApprovalWaits(states: ReadonlyMap<string, GoalState>): boolean {
  return [...states.values()].some((s) => s.goal.kind === "approval" && s.producing?.kind === "wait" && s.producing.who === "owner");
}

/** `1 open note`, `2 open notes`. */
export const notesText = (notes: readonly string[]) => `${notes.length} open note${notes.length === 1 ? "" : "s"}`;

export function waitingItems(issue: string, entries: readonly Entry[]): { owner: Item[]; world: Item[] } {
  const owner: Item[] = [];
  const world: Item[] = [];
  const h = readHistory(entries);
  const graph = h.pinned;
  if (!graph || issuePhase(h) !== "open" || finishedPolicy(entries, graph) || isIdle(h)) return { owner, world };
  const esc = openEscalation(h);
  if (esc) {
    owner.push({ at: Date.parse(esc.at), seq: esc.seq, text: `${issue} escalation: ${esc.data.reason} -> flaiwheel approve|reject ${issue} escalation` });
  }
  // every open question; `answer` answers the newest first
  for (const q of openQuestions(h)) {
    owner.push({ at: Date.parse(q.asked.at), seq: q.asked.seq, text: `${issue} question from ${q.run.run}: ${JSON.stringify(q.asked.data.question)} -> flaiwheel answer ${issue} <text>` });
  }
  const notes = openFindings(h).filter((f) => !f.data.blocking).map((f) => f.data.fid);
  for (const [name, s] of goalStates(entries, graph)) {
    if (s.producing?.kind !== "wait") continue;
    const w = h.waiting.get(name)?.at(-1);
    const v = w ? versionsText(entries, graph, name, w.data.versions) : "";
    const item = { at: Date.parse(s.producing.at), seq: s.producing.seq, text: `${issue} ${name}${v ? ` · ${v}` : ""}` };
    // an approval names the open notes, so the owner reads them before approving (issue #7)
    const read = s.goal.kind === "approval" && notes.length > 0 ? ` · ${notesText(notes)}: flaiwheel status ${issue}` : "";
    if (s.producing.who === "owner") owner.push({ ...item, text: `${item.text}${read} -> flaiwheel approve ${issue} ${name}` });
    else world.push(item);
  }
  return { owner, world };
}

/** A visible issue left idle by its policy labels (two, or a name that is no policy): the fix the owner makes. */
export function labelFix(rt: Runtime, issue: string, h: History): Item | undefined {
  if (issuePhase(h) === "closed") return undefined;
  const m = observedLookup(rt.load, rt.config.owner, h);
  if (!m || !("idle" in m) || m.fix === undefined) return undefined;
  const seen = latestObserved(h, OBSERVED.issue)!;
  return { at: Date.parse(seen.at), seq: seen.seq, text: `${issue} ${m.fix}` };
}

export function renderWaiting(rt: Runtime, skipped: IssueListing[]): string {
  const owner: Item[] = [];
  const world: Item[] = [];
  for (const issue of knownIssues(rt.paths)) {
    const entries = readJournal(rt.paths, issue);
    const items = waitingItems(issue, entries);
    owner.push(...items.owner);
    world.push(...items.world);
    const fix = labelFix(rt, issue, readHistory(entries));
    if (fix) owner.push(fix);
  }
  return waitingText(owner, world, skipped);
}

export function waitingText(owner: readonly Item[], world: readonly Item[], skipped: readonly IssueListing[]): string {
  const newest = (a: Item, b: Item) => b.at - a.at || b.seq - a.seq;
  const out: string[] = [];
  if (owner.length > 0) out.push("# Waiting for you", "", ...[...owner].sort(newest).map((i) => `- ${i.text}`), "");
  if (world.length > 0) out.push("# Waiting on the world", "", ...[...world].sort(newest).map((i) => `- ${i.text}`), "");
  const bad = skipped.filter((l): l is Extract<IssueListing, { ok: false }> => !l.ok);
  if (bad.length > 0) out.push("# Skipped issues (malformed)", "", ...bad.map((l) => `- issue #${l.number} (${l.file}): ${l.error}`), "");
  return out.join("\n");
}

export function writeWaiting(rt: Runtime, skipped: IssueListing[]): void {
  writeFileAtomic(rt.paths.waiting, renderWaiting(rt, skipped));
}
