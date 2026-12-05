/**
 * split, IO half (fan-out experiment, fanout-goals §2): reads the approved table from the subject folder's
 * `slices.json` (`{ slices: [{ id, title, depends_on, replaces?, do? }] }`), makes `story/<subject>` at the base head
 * in the subject's worktree and pushes it, then starts a child `<subject>-<slice>` for each slice with no journal.
 * A child's journal is written whole in one step (the child-of relation, then `subject.started`), so a crash leaves
 * no half-made child; a journal that exists is a child made, never made again. The children start working next tick.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { loadRepo } from "../../config/read.ts";
import { createJournal, readJournal } from "../../journal/index.ts";
import { baseRef, relationOf, remote, storyBranch, type SubjectContext } from "../../runtime/context.ts";
import type { DoorEffect, DoorOutcome, DoorRequest } from "../../runtime/effects.ts";
import type { Json } from "../../schema/index.ts";
import { revParse } from "../../util/git.ts";
import { branchExists, ensureWorktree } from "../../util/worktree.ts";
import { childOf, SliceRow } from "../triggers/child-of.ts";

/** slices.json as the writer/slice skill writes it. */
export const SlicesFile = z.object({ slices: z.array(SliceRow).min(1) });

/** The table in the subject folder's slices.json; a string says why there is none. */
export function readSlices(ctx: SubjectContext): SliceRow[] | string {
  const file = join(ctx.paths.subjectDir(ctx.subject), "slices.json");
  if (!existsSync(file)) return `no slices.json in ${ctx.subject}'s folder`;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (err) {
    return `slices.json is not JSON: ${err instanceof Error ? err.message : String(err)}`;
  }
  const r = SlicesFile.safeParse(raw);
  if (!r.success) return `slices.json is refused: ${r.error.issues.map((i) => `${i.path.join(".") || "(root)"} ${i.message}`).join("; ")}`;
  return r.data.slices;
}

const childId = (ctx: SubjectContext, row: SliceRow) => `${ctx.subject}-${row.id}`;

/** The rows whose child journal was made by this crossing (its key is in the child's relation). */
function madeBy(ctx: SubjectContext, table: readonly SliceRow[], key: string): string[] {
  return table
    .filter((row) => {
      const rel = relationOf(readJournal(ctx.paths, childId(ctx, row)), childOf.name) as { key?: unknown } | undefined;
      return rel?.key === key;
    })
    .map((row) => row.id);
}

function finished(ctx: SubjectContext, req: DoorRequest, table: SliceRow[]): DoorOutcome {
  const made = madeBy(ctx, table, req.key);
  const summary = `children: ${made.length > 0 ? made.join(", ") : "none new"}`;
  return { ok: true, result: { summary, table: table as unknown as Json, made }, versions: req.versions };
}

function fail(req: DoorRequest, error: string): DoorOutcome {
  return { ok: false, result: { error }, versions: req.versions };
}

/** `story/<subject>` locally at the base head (in the subject's worktree) and on the remote. */
function ensureStoryBranch(ctx: SubjectContext): string {
  const branch = storyBranch(ctx.subject);
  const r = remote(ctx);
  if (!branchExists(ctx.repo, branch)) {
    r.fetchBase(ctx.config.base);
    ensureWorktree(ctx.repo, ctx.paths.worktree(ctx.subject), branch, baseRef(ctx));
  }
  if (r.head(branch) === undefined) r.pushCommit(revParse(ctx.repo, `refs/heads/${branch}`), branch);
  return branch;
}

function startedOf(ctx: SubjectContext) {
  const s = ctx.journal.entries.find((e) => e.kind === "subject.started");
  if (s?.kind !== "subject.started") throw new Error(`${ctx.subject} has not started`);
  return s.data;
}

export const splitEffect: DoorEffect = {
  lookup(ctx, req) {
    const table = readSlices(ctx);
    if (typeof table === "string") return undefined;
    if (remote(ctx).head(storyBranch(ctx.subject)) === undefined) return undefined;
    if (!table.every((row) => existsSync(ctx.paths.journal(childId(ctx, row))))) return undefined;
    return finished(ctx, req, table);
  },

  effect(ctx, req) {
    const table = readSlices(ctx);
    if (typeof table === "string") return fail(req, table);
    const child = req.params.child;
    if (typeof child !== "string") return fail(req, "split needs with: { child: <policy> }");
    const load = loadRepo(ctx.repo);
    const graph = load.policies.find((p) => p.name === child)?.graph;
    if (!graph) return fail(req, `policy ${child} is not loaded${load.refusals.length > 0 ? `: ${load.refusals.map((x) => x.message).join("; ")}` : ""}`);
    if (!graph.starts || !("child-of" in graph.starts)) return fail(req, `policy ${child} does not start as child-of`);
    const parent = startedOf(ctx);
    // the parent's branch first: a child's base must exist before the child does
    ensureStoryBranch(ctx);
    for (const row of table) {
      const subject = childId(ctx, row);
      if (existsSync(ctx.paths.journal(subject))) continue;
      createJournal(
        ctx.paths,
        subject,
        [
          {
            author: "world",
            input: {
              kind: "observed",
              data: { sensor: childOf.name, key: ctx.subject, value: { parent: ctx.subject, slice: row, table, key: req.key } as unknown as Json },
            },
          },
          {
            author: "runtime",
            input: {
              kind: "subject.started",
              data: { policy: child, graph, issue: parent.issue, title: `${parent.title} / ${row.title}`, owner: ctx.config.owner },
            },
          },
        ],
        ctx.journal.clock,
      );
    }
    return finished(ctx, req, table);
  },
};
