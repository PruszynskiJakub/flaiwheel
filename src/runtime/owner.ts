/**
 * Owner commands that write (SPEC §11): `approve`, `reject`, `answer`. The author is `owner`, from the entry point.
 * `approve` and `reject` are refused (exit 3) unless the goal is waiting for the owner; nothing is written then.
 */
import { goalStates, openEscalation, readHistory } from "../kernel/index.ts";
import { JournalConflict } from "../journal/index.ts";
import type { Entry } from "../schema/index.ts";
import type { SubjectContext } from "./context.ts";
import { subjectContext, type Runtime } from "./repo.ts";
import { blockedText } from "./status.ts";
import { versionsText } from "./summary.ts";
import { openQuestion } from "./waiting.ts";

export interface CommandResult {
  code: number;
  out: string[];
  err?: string[];
  /** `out` is already one JSON value (`--json`). */
  json?: boolean;
}

export const ok = (...out: string[]): CommandResult => ({ code: 0, out });
export const refused = (line: string): CommandResult => ({ code: 3, out: [], err: [line] });
export const failed = (line: string, code = 1): CommandResult => ({ code, out: [], err: [line] });

/** Decide against the journal as read, append; on a conflict (a tick wrote meanwhile) read again and decide again. */
export function withRetry(ctx: SubjectContext, body: () => CommandResult): CommandResult {
  for (let i = 0; ; i++) {
    try {
      return body();
    } catch (err) {
      if (!(err instanceof JournalConflict) || i >= 4) throw err;
      ctx.journal.reload();
    }
  }
}

function openSubject(rt: Runtime, subject: string): SubjectContext | CommandResult {
  if (!/^issue-[1-9][0-9]*$/.test(subject)) return failed(`not a subject: ${subject}`, 2);
  const ctx = subjectContext(rt, subject);
  if (ctx.journal.entries.length === 0) return failed(`no subject ${subject}`);
  return ctx;
}

export function decide(rt: Runtime, subject: string, goal: string, verdict: "approve" | "reject", note?: string): CommandResult {
  const c = openSubject(rt, subject);
  if (!("journal" in c)) return c;
  const ctx = c;
  return withRetry(ctx, () => {
    const entries = ctx.journal.entries;
    const h = readHistory(entries);
    const graph = h.pinned;
    if (!graph) return failed(`no subject ${subject}`);
    if (h.closed) return refused(`refused: ${subject} is closed (${h.closed.data.reason})`);
    let versions: Record<string, string> = {};
    if (goal === "escalation") {
      const esc = openEscalation(h);
      const asked = esc && (h.waiting.get("escalation") ?? []).some((w) => w.seq > esc.seq);
      if (!asked) return refused("refused: escalation is not waiting");
    } else {
      const states = goalStates(entries, graph);
      const s = states.get(goal);
      if (!s) return failed(`no goal ${goal} in ${subject}`);
      if (s.state !== "producing" || s.producing?.kind !== "wait" || s.producing.who !== "owner") {
        const why = s.state === "blocked" ? `blocked: ${blockedText(s)}` : s.state;
        return refused(`refused: ${goal} is not waiting (${why})`);
      }
      versions = h.waiting.get(goal)?.at(-1)?.data.versions ?? s.versions;
    }
    const e: Entry = ctx.journal.append("owner", {
      kind: "decided",
      data: { goal, verdict, versions },
      ...(note !== undefined ? { note } : {}),
    });
    const v = versionsText(ctx.journal.entries, graph, goal, versions);
    return ok(`${verdict === "approve" ? "approved" : "rejected"} ${goal}${v ? ` · ${v}` : ""} (${e.id})`);
  });
}

export function answer(rt: Runtime, subject: string, text: string): CommandResult {
  const c = openSubject(rt, subject);
  if (!("journal" in c)) return c;
  const ctx = c;
  return withRetry(ctx, () => {
    const h = readHistory(ctx.journal.entries);
    if (h.closed) return refused(`refused: ${subject} is closed (${h.closed.data.reason})`);
    const q = openQuestion(h);
    if (!q) return refused(`refused: ${subject} has no open question`);
    const e = ctx.journal.append("owner", { kind: "answered", data: { text } });
    return ok(`answered ${q.run} (${e.id})`);
  });
}
