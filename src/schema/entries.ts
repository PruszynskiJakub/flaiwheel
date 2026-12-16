import { z } from "zod";
import { FileName, formatZodError, ISSUE_SRC, IssueId, Json, Name, RUN_RE, RunId, runIssue, Versions } from "./common.ts";
import { FlatGraph } from "./graph.ts";

// Authors (SPEC §6, §10.4)

export type AuthorKind = "runtime" | "world" | "owner" | "agent";
export type Author = "runtime" | "world" | "owner" | `agent:${string}`;

export const Author = z.union([
  z.literal("runtime"),
  z.literal("world"),
  z.literal("owner"),
  z.templateLiteral(["agent:", z.string().regex(RUN_RE)]),
]);

export function authorKind(author: Author): AuthorKind {
  return author.startsWith("agent:") ? "agent" : (author as AuthorKind);
}

/** The run of an `agent:<run>` author; null for the others. */
export function authorRun(author: Author): string | null {
  return author.startsWith("agent:") ? author.slice("agent:".length) : null;
}

// Entry data, one strict schema per kind (SPEC §6)

/** A goal name, or `escalation` (also a kebab name) where the owner is asked whether to go on. */
const GoalOrEscalation = Name;
const FindingId = z.string().regex(/^F[1-9][0-9]*$/, "must be F<n>");
/** The code's diff a finding was raised or resolved at (`$change`); empty when there is none. */
const FindingDiff = z.string();
const OneLine = z.string().min(1).regex(/^[^\r\n]*$/, "must be one line");
const Sha256Hex = z.string().regex(/^[0-9a-f]{64}$/, "must be a sha256 in lower-case hex");
/** `<issue>/<goal>/<n>` each time an action is taken, `<issue>/<goal>/undo-<n>` for an undo (SPEC §6, §8). */
const ActionKey = z.string().regex(new RegExp(`^${ISSUE_SRC}/[a-z][a-z0-9-]*/(undo-)?[1-9][0-9]*$`), "must be <issue>/<goal>/<n> or <issue>/<goal>/undo-<n>");

export const ENTRY_DATA = {
  observed: z.strictObject({ name: Name, key: z.string().min(1), value: Json }),
  "issue.started": z.strictObject({
    policy: Name,
    graph: FlatGraph,
    number: z.number().int().positive(),
    title: z.string(),
    owner: z.string().min(1),
  }),
  "issue.closed": z.strictObject({ reason: Name }),
  "policy.migrated": z.strictObject({ graph: FlatGraph }),
  "policy.swapped": z.strictObject({ from: Name, to: Name, graph: FlatGraph }),
  "run.planned": z.strictObject({
    run: RunId,
    goal: Name,
    reason: z.string().min(1),
    rework: z.boolean(),
    /** The goal whose failure (or rejection) sent this run, when it is another goal. */
    from: Name.optional(),
  }),
  "run.started": z.strictObject({
    run: RunId,
    goal: Name,
    /** The goal's `by:` name as written (SPEC §3). */
    executor: Name,
    /** The harness and model of the definition that ran, after aliases, `default` and fallback. */
    harness: z.string().min(1),
    model: z.string().min(1).nullable(),
    workspace: z.enum(["worktree", "copy"]),
    cwd: z.string().min(1),
    versions: Versions,
    /** repo.yaml's `setup:` in the workspace before the run, when the home names one (ruling R19); `reason` when it failed. */
    setup: z.strictObject({ ok: z.boolean(), log: z.string().min(1), reason: z.string().min(1).optional() }).optional(),
  }),
  "run.crashed": z.strictObject({ run: RunId }),
  /** `time`: past `limits.time`; `closed`: the issue closed while the run was live (rebuild-rulings R18); `idle`: the issue went idle (unassigned, its policy label gone or its policy finished); `swap`: a person swapped its policy. */
  "run.stopped": z.strictObject({ run: RunId, reason: z.enum(["time", "closed", "idle", "swap"]) }),
  "run.cost": z.strictObject({ run: RunId, tokens: z.number().int().min(0) }),
  "action.requested": z.strictObject({
    action: Name,
    goal: Name,
    key: ActionKey,
    params: z.record(z.string().min(1), Json),
  }),
  "action.finished": z.strictObject({
    action: Name,
    goal: Name,
    key: ActionKey,
    ok: z.boolean(),
    result: Json,
    replayed: z.boolean(),
    versions: Versions,
  }),
  evidence: z.strictObject({
    goal: Name,
    ok: z.boolean(),
    versions: Versions,
    /** What the goal made: `{ diff, tree }` for code, `{ text }` for files; empty when the entry is the version. */
    version: z.record(z.string().min(1), z.string().min(1)),
    detail: z.record(z.string().min(1), Json),
    /** The agent run that vouched for it; absent for a check. */
    run: RunId.optional(),
  }),
  waiting: z.strictObject({ goal: GoalOrEscalation, who: z.enum(["owner", "world"]), versions: Versions }),
  escalated: z.strictObject({ reason: z.string().min(1), goal: Name.optional() }),
  "finding.raised": z.strictObject({ fid: FindingId, blocking: z.boolean(), title: OneLine, diff: FindingDiff }),
  "finding.resolved": z.strictObject({ fid: FindingId, diff: FindingDiff }),
  "question.asked": z.strictObject({ question: z.string().min(1) }),
  "run.ended": z.strictObject({
    status: z.enum(["ok", "waiting", "stuck"]),
    /** Each delivered file's sha256, on `ok`. */
    files: z.record(FileName, Sha256Hex).optional(),
  }),
  decided: z.strictObject({ goal: GoalOrEscalation, verdict: z.enum(["approve", "reject"]), versions: Versions }),
  answered: z.strictObject({ text: z.string().min(1) }),
} as const;

export type EntryKind = keyof typeof ENTRY_DATA;
export const ENTRY_KINDS = Object.keys(ENTRY_DATA) as EntryKind[];
export type EntryData<K extends EntryKind> = z.infer<(typeof ENTRY_DATA)[K]>;

/** Who may write each kind (SPEC §6). */
export const ENTRY_AUTHOR: Record<EntryKind, AuthorKind> = {
  observed: "world",
  "issue.started": "runtime",
  "issue.closed": "runtime",
  "policy.migrated": "owner",
  "policy.swapped": "runtime",
  "run.planned": "runtime",
  "run.started": "runtime",
  "run.crashed": "runtime",
  "run.stopped": "runtime",
  "run.cost": "runtime",
  "action.requested": "runtime",
  "action.finished": "runtime",
  evidence: "runtime",
  waiting: "runtime",
  escalated: "runtime",
  "finding.raised": "agent",
  "finding.resolved": "agent",
  "question.asked": "agent",
  "run.ended": "agent",
  decided: "owner",
  answered: "owner",
};

// Envelope (SPEC §6)

export const Envelope = z.strictObject({
  v: z.literal(1),
  seq: z.number().int().positive(),
  id: z.string().min(1),
  at: z.iso.datetime(),
  issue: IssueId,
  author: Author,
  run: RunId.optional(),
  cause: z.number().int().positive().optional(),
  kind: z.enum(ENTRY_KINDS as [EntryKind, ...EntryKind[]]),
  data: z.unknown(),
  note: z.string().min(1).optional(),
});

type EnvelopeBase = Omit<z.infer<typeof Envelope>, "kind" | "data" | "author"> & { author: Author };
export type EntryOf<K extends EntryKind> = EnvelopeBase & { kind: K; data: EntryData<K> };
export type Entry = { [K in EntryKind]: EntryOf<K> }[EntryKind];

export type ValidateResult = { ok: true; entry: Entry } | { ok: false; error: string };

/**
 * Validate one journal entry: envelope, the kind's data, the author kind, and the cross-field rules.
 * Pure. Returns the parsed entry or a one-line error. "finding.* only for a findings goal" needs the graph, so the
 * agent entry point checks it, not this function.
 */
export function validateEntry(raw: unknown): ValidateResult {
  const env = Envelope.safeParse(raw);
  if (!env.success) return { ok: false, error: formatZodError(env.error) };
  const e = env.data;
  const kind = e.kind;
  const data = ENTRY_DATA[kind].safeParse(e.data);
  if (!data.success) return { ok: false, error: `${kind}: data.${formatZodError(data.error)}` };
  const entry = { ...e, data: data.data } as Entry;
  const err = crossFieldError(entry);
  return err ? { ok: false, error: `${kind}: ${err}` } : { ok: true, entry };
}

function crossFieldError(e: Entry): string | null {
  if (e.id !== `${e.issue}:${e.seq}`) return `id must be ${e.issue}:${e.seq}`;
  if (e.cause !== undefined && e.cause >= e.seq) return "cause must be an earlier seq";

  const who = authorKind(e.author);
  const required = ENTRY_AUTHOR[e.kind];
  if (who !== required) return `author must be ${required === "agent" ? "agent:<run>" : required}, not ${e.author}`;

  const aRun = authorRun(e.author);
  if (aRun !== null) {
    if (runIssue(aRun) !== e.issue) return `author run ${aRun} is not of ${e.issue}`;
    if (e.run !== undefined && e.run !== aRun) return `run must equal the author's run ${aRun}`;
  }
  if (e.run !== undefined && runIssue(e.run) !== e.issue) return `run ${e.run} is not of ${e.issue}`;
  const dataRun = (e.data as { run?: unknown }).run;
  if (typeof dataRun === "string" && runIssue(dataRun) !== e.issue) {
    return `data.run ${dataRun} is not of ${e.issue}`;
  }

  switch (e.kind) {
    case "run.ended":
      if (e.data.status === "stuck" && e.note === undefined) return "a stuck run needs a note";
      if (e.data.files !== undefined && e.data.status !== "ok") return "files are recorded only on ok";
      break;
    case "decided":
      if (e.data.verdict === "reject" && e.note === undefined) return "a rejection needs a note";
      break;
    case "action.requested":
    case "action.finished":
      if (!e.data.key.startsWith(`${e.issue}/${e.data.goal}/`)) {
        return `key must be ${e.issue}/${e.data.goal}/<n> or ${e.issue}/${e.data.goal}/undo-<n>`;
      }
      break;
    case "waiting":
      if (e.data.goal === "escalation" && e.data.who !== "owner") return "an escalation waits for the owner";
      break;
  }
  return null;
}
