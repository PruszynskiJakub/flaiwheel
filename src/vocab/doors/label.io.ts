/**
 * label, IO half (SPEC §8): add `triage:<outcome>` to the issue and one comment with the outcome's note.
 * Replay finds the label there. The comment goes first, so a label on the issue means the comment is there too.
 */
import { issueNumber, tracker, type SubjectContext } from "../../runtime/context.ts";
import type { DoorEffect, DoorOutcome, DoorRequest } from "../../runtime/effects.ts";

/**
 * The outcome the kernel keyed this crossing on (its `versions`: the decision of the `on:` goal), and the note
 * recorded with it: from the decider run whose ok evidence carries that outcome, else the latest entry naming it.
 * Never simply the latest outcome: a later one may have no evidence yet, or come from another run.
 */
function outcomeOf(ctx: SubjectContext, req: DoorRequest): { outcome: string; note: string } | undefined {
  const named = new Set(Object.entries(req.versions).filter(([k]) => k !== "tree" && k !== "base").map(([, v]) => v));
  const entries = ctx.journal.entries;
  const ev = entries.findLast((e) => e.kind === "evidence" && e.data.ok && typeof e.data.product.outcome === "string" && named.has(e.data.product.outcome));
  const run = ev?.kind === "evidence" ? ev.data.run : undefined;
  const e = entries.findLast(
    (x) => x.kind === "outcome.recorded" && named.has(x.data.outcome) && (run === undefined || x.author === `agent:${run}`),
  );
  return e?.kind === "outcome.recorded" ? { outcome: e.data.outcome, note: e.note ?? "" } : undefined;
}

function ok(req: DoorRequest, label: string, issue: number, comments: number): DoorOutcome {
  const summary = `${label}, ${comments} comment${comments === 1 ? "" : "s"}`;
  return { ok: true, result: { summary, label, issue }, versions: req.versions };
}

export const labelEffect: DoorEffect = {
  lookup(ctx, req) {
    const o = outcomeOf(ctx, req);
    if (!o) return undefined;
    const n = issueNumber(ctx.subject);
    const r = tracker(ctx).read(n);
    if (!r?.ok) return undefined;
    const label = `triage:${o.outcome}`;
    if (!r.issue.labels.includes(label)) return undefined;
    return ok(req, label, n, r.issue.comments.includes(o.note) ? 1 : 0);
  },
  effect(ctx, req) {
    const o = outcomeOf(ctx, req);
    if (!o) return { ok: false, result: { error: "no outcome recorded" }, versions: req.versions };
    const n = issueNumber(ctx.subject);
    const t = tracker(ctx);
    const label = `triage:${o.outcome}`;
    let comments = 0;
    if (o.note !== "") {
      if (!t.get(n).comments.includes(o.note)) t.addComment(n, o.note);
      comments = 1;
    }
    t.addLabel(n, label);
    return ok(req, label, n, comments);
  },
};
