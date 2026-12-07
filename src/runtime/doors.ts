/**
 * Crossing doors (SPEC §8): `door.requested` before the effect, `door.finished` after. Before an effect the door
 * looks up whether it already happened (the forge, the remote, the tracker) and if so records what is there.
 * A `door.requested` without `door.finished` (a crash between effect and journal) is replayed the same way.
 */
import { goalStates, pinnedGraph } from "../kernel/index.ts";
import type { Entry, EntryOf, Json, Versions } from "../schema/index.ts";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { deliveredTextOn, type DeliveredText } from "../vocab/context.io.ts";
import { DOOR_EFFECTS } from "../vocab/doors/index.io.ts";
import type { IssueContext } from "./context.ts";
import type { DoorRequest, DoorResult } from "./effects.ts";
import { issueContext, type Runtime } from "./repo.ts";

export interface CrossOptions {
  /** Called right after a door's effect, before `door.finished` (fault injection: `FLAIWHEEL_FAULT=<door>.after_effect`). */
  afterEffect?: (door: string) => void;
}

/** The fault hook of SPEC Appendix A: the process dies right after the named door's effect (exit 137). */
export function faultHook(env: Record<string, string | undefined> = process.env): CrossOptions["afterEffect"] {
  const fault = env.FLAIWHEEL_FAULT;
  if (!fault) return undefined;
  return (door) => {
    if (fault === `${door}.after_effect`) process.exit(137);
  };
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Look up, else do the effect; an effect that throws fails the door with its message. */
async function perform(ctx: IssueContext, req: DoorRequest, opts: CrossOptions): Promise<DoorResult> {
  const eff = DOOR_EFFECTS[req.door];
  if (!eff) return { ok: false, result: { error: `unknown door ${req.door}` }, versions: req.versions };
  let found: DoorResult | undefined;
  try {
    found = await eff.lookup(ctx, req);
  } catch (err) {
    return { ok: false, result: { error: message(err) }, versions: req.versions };
  }
  if (found) return found;
  let out: DoorResult;
  try {
    out = await eff.effect(ctx, req);
  } catch (err) {
    return { ok: false, result: { error: message(err) }, versions: req.versions };
  }
  // only after an effect that was done: not after a failure (a forbidden word, a conflict), where nothing happened
  if (out.ok) opts.afterEffect?.(req.door);
  return out;
}

function finish(ctx: IssueContext, req: DoorRequest, out: DoorResult, replayed: boolean, cause: number): EntryOf<"door.finished"> {
  const result: Record<string, Json> = {};
  for (const [k, v] of Object.entries(out.result)) if (v !== undefined) result[k] = v as Json;
  return ctx.journal.append("runtime", {
    kind: "door.finished",
    data: { door: req.door, goal: req.goal, key: req.key, ok: out.ok, result, replayed, versions: out.versions },
    cause,
  }) as EntryOf<"door.finished">;
}

/** Cross a door the kernel asked for (`cross_door`). Returns the two entries written. */
export async function crossDoor(ctx: IssueContext, req: DoorRequest, opts: CrossOptions = {}): Promise<[Entry, EntryOf<"door.finished">]> {
  const requested = ctx.journal.append("runtime", {
    kind: "door.requested",
    data: { door: req.door, goal: req.goal, key: req.key, params: req.params },
  });
  const out = await perform(ctx, req, opts);
  return [requested, finish(ctx, req, out, false, requested.seq)];
}

/** Doors requested and never finished, oldest first. */
export function unfinishedDoors(entries: readonly Entry[]): EntryOf<"door.requested">[] {
  const finished = new Set(entries.filter((e) => e.kind === "door.finished").map((e) => (e as EntryOf<"door.finished">).data.key));
  return entries.filter((e): e is EntryOf<"door.requested"> => e.kind === "door.requested" && !finished.has(e.data.key));
}

/**
 * Replay unfinished doors (SPEC §12 reconcile). The versions are the goal's current ones, as the kernel derives
 * them from the journal now; a door's own lookup replaces the ones its effect moved. Every unfinished door is
 * finished whatever the issue's state (an open escalation, a goal a migration dropped: `versions: {}`): the
 * crossing began before, and the lookup runs first (NOTES.md, chunk 4).
 */
export async function replayDoors(ctx: IssueContext, opts: CrossOptions = {}): Promise<EntryOf<"door.finished">[]> {
  const out: EntryOf<"door.finished">[] = [];
  for (const r of unfinishedDoors(ctx.journal.entries)) {
    const graph = pinnedGraph(ctx.journal.entries);
    const versions: Versions = graph ? (goalStates(ctx.journal.entries, graph).get(r.data.goal)?.versions ?? {}) : {};
    const req: DoorRequest = { door: r.data.door, goal: r.data.goal, key: r.data.key, params: r.data.params, versions };
    out.push(finish(ctx, req, await perform(ctx, req, opts), true, r.seq));
  }
  return out;
}

/**
 * The delivered text a goal stands for: for an agent goal with `files:`, its last file as the run behind its latest
 * ok evidence wrote it (`runs/<run>/out/<file>`); for a door goal, the text of the goal it is `on:` (what `open-pr`
 * and `comment` post). Undefined when there is none yet, or the file is gone.
 */
export function deliveredTextOf(rt: Runtime, issue: string, goal: string): DeliveredText | undefined {
  const ctx = issueContext(rt, issue);
  const g = pinnedGraph(ctx.journal.entries)?.goals.find((x) => x.name === goal);
  if (g?.keyword !== "by") return deliveredTextOn(ctx, goal);
  const file = g.delivers?.files?.at(-1);
  if (file === undefined) return undefined;
  const ev = ctx.journal.entries.findLast((e) => e.kind === "evidence" && e.data.goal === goal && e.data.ok && e.data.run !== undefined);
  const run = ev?.kind === "evidence" ? ev.data.run : undefined;
  if (run === undefined) return undefined;
  const path = join(ctx.paths.run(run).out, file);
  return existsSync(path) ? { run, file: path, text: readFileSync(path, "utf8") } : undefined;
}
