/**
 * Taking actions (SPEC §8): `action.requested` before the effect, `action.finished` after. Before an effect the action
 * looks up whether it already happened (the forge, the remote, the tracker) and if so records what is there.
 * A `action.requested` without `action.finished` (a crash between effect and journal) is replayed the same way.
 */
import { goalStates, pinnedGraph } from "../kernel/index.ts";
import type { Entry, EntryOf, Json, Versions } from "../schema/index.ts";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { deliveredTextOn, type DeliveredText } from "../vocab/context.io.ts";
import { namedFiles } from "../vocab/delivered/index.ts";
import { ACTION_EFFECTS } from "../vocab/actions/index.io.ts";
import type { IssueContext } from "./context.ts";
import type { ActionRequest, ActionResult } from "./effects.ts";
import { issueContext, type Runtime } from "./repo.ts";

export interface TakeOptions {
  /** Called right after an action's effect, before `action.finished` (fault injection: `FLAIWHEEL_FAULT=<action>.after_effect`). */
  afterEffect?: (action: string) => void;
}

/** The fault hook of SPEC Appendix A: the process dies right after the named action's effect (exit 137). */
export function faultHook(env: Record<string, string | undefined> = process.env): TakeOptions["afterEffect"] {
  const fault = env.FLAIWHEEL_FAULT;
  if (!fault) return undefined;
  return (action) => {
    if (fault === `${action}.after_effect`) process.exit(137);
  };
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Look up, else do the effect; an effect that throws fails the action with its message. */
async function perform(ctx: IssueContext, req: ActionRequest, opts: TakeOptions): Promise<ActionResult> {
  const eff = ACTION_EFFECTS[req.action];
  if (!eff) return { ok: false, result: { error: `unknown action ${req.action}` }, versions: req.versions };
  let found: ActionResult | undefined;
  try {
    found = await eff.lookup(ctx, req);
  } catch (err) {
    return { ok: false, result: { error: message(err) }, versions: req.versions };
  }
  if (found) return found;
  let out: ActionResult;
  try {
    out = await eff.effect(ctx, req);
  } catch (err) {
    return { ok: false, result: { error: message(err) }, versions: req.versions };
  }
  // only after an effect that was done: not after a failure (a forbidden word, a conflict), where nothing happened
  if (out.ok) opts.afterEffect?.(req.action);
  return out;
}

function finish(ctx: IssueContext, req: ActionRequest, out: ActionResult, replayed: boolean, cause: number): EntryOf<"action.finished"> {
  const result: Record<string, Json> = {};
  for (const [k, v] of Object.entries(out.result)) if (v !== undefined) result[k] = v as Json;
  return ctx.journal.append("runtime", {
    kind: "action.finished",
    data: { action: req.action, goal: req.goal, key: req.key, ok: out.ok, result, replayed, versions: out.versions },
    cause,
  }) as EntryOf<"action.finished">;
}

/** Take an action the kernel asked for (`take_action`). Returns the two entries written. */
export async function takeAction(ctx: IssueContext, req: ActionRequest, opts: TakeOptions = {}): Promise<[Entry, EntryOf<"action.finished">]> {
  const requested = ctx.journal.append("runtime", {
    kind: "action.requested",
    data: { action: req.action, goal: req.goal, key: req.key, params: req.params },
  });
  const out = await perform(ctx, req, opts);
  return [requested, finish(ctx, req, out, false, requested.seq)];
}

/** Actions requested and never finished, oldest first. */
export function unfinishedActions(entries: readonly Entry[]): EntryOf<"action.requested">[] {
  const finished = new Set(entries.filter((e) => e.kind === "action.finished").map((e) => (e as EntryOf<"action.finished">).data.key));
  return entries.filter((e): e is EntryOf<"action.requested"> => e.kind === "action.requested" && !finished.has(e.data.key));
}

/**
 * Replay unfinished actions (SPEC §12 reconcile). The versions are the goal's current ones, as the kernel derives
 * them from the journal now; an action's own lookup replaces the ones its effect moved. Every unfinished action is
 * finished whatever the issue's state (an open escalation, a goal a migration dropped: `versions: {}`): the
 * taking began before, and the lookup runs first (NOTES.md, chunk 4).
 */
export async function replayActions(ctx: IssueContext, opts: TakeOptions = {}): Promise<EntryOf<"action.finished">[]> {
  const out: EntryOf<"action.finished">[] = [];
  for (const r of unfinishedActions(ctx.journal.entries)) {
    const graph = pinnedGraph(ctx.journal.entries);
    const versions: Versions = graph ? (goalStates(ctx.journal.entries, graph).get(r.data.goal)?.versions ?? {}) : {};
    const req: ActionRequest = { action: r.data.action, goal: r.data.goal, key: r.data.key, params: r.data.params, versions };
    out.push(finish(ctx, req, await perform(ctx, req, opts), true, r.seq));
  }
  return out;
}

/**
 * The delivered text a goal stands for: for an AI goal that makes files, its first file as the run behind its latest
 * ok evidence wrote it (`runs/<run>/out/<file>`); for an action, the text of the file goal its `redo-when:` names
 * (what `open-pr` and `comment` post). Undefined when there is none yet, or the file is gone.
 */
export function deliveredTextOf(rt: Runtime, issue: string, goal: string): DeliveredText | undefined {
  const ctx = issueContext(rt, issue);
  const g = pinnedGraph(ctx.journal.entries)?.goals.find((x) => x.name === goal);
  if (g?.kind !== "ai") return deliveredTextOn(ctx, goal);
  const file = namedFiles(g)[0];
  if (file === undefined) return undefined;
  const ev = ctx.journal.entries.findLast((e) => e.kind === "evidence" && e.data.goal === goal && e.data.ok && e.data.run !== undefined);
  const run = ev?.kind === "evidence" ? ev.data.run : undefined;
  if (run === undefined) return undefined;
  const path = join(ctx.paths.run(run).out, file);
  return existsSync(path) ? { run, file: path, text: readFileSync(path, "utf8") } : undefined;
}
