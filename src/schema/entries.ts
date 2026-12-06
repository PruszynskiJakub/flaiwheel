import { z } from "zod";
import {
  Capability,
  CapabilityRef,
  formatZodError,
  Json,
  Name,
  RUN_RE,
  RunId,
  SUBJECT_SRC,
  SubjectId,
  subjectOfRun,
  Versions,
} from "./common.ts";
import { FlatGraph } from "./graph.ts";

// Authors (SPEC §6, §10.5)

export type AuthorClass = "runtime" | "world" | "owner" | "agent";
export type Author = "runtime" | "world" | "owner" | `agent:${string}`;

export const Author = z.union([
  z.literal("runtime"),
  z.literal("world"),
  z.literal("owner"),
  z.templateLiteral(["agent:", z.string().regex(RUN_RE)]),
]);

export function authorClass(author: Author): AuthorClass {
  return author.startsWith("agent:") ? "agent" : (author as AuthorClass);
}

/** The run of an `agent:<run>` author; null for the others. */
export function authorRun(author: Author): string | null {
  return author.startsWith("agent:") ? author.slice("agent:".length) : null;
}

// Entry data, one strict schema per kind (SPEC §6)

const GoalOrEscalation = Name; // `escalation` is a kebab name too
// experiment (capabilities-decomposed.md): a decider goal names its values (`with: { of }`); the agent command checks them
const Outcome = Name;
export type Outcome = z.infer<typeof Outcome>;
const DiffId = z.string().min(1);
const FindingId = z.string().regex(/^F[1-9][0-9]*$/, "must be F<n>");
const DoorKey = z.string().regex(new RegExp(`^${SUBJECT_SRC}/[a-z][a-z0-9-]*/[1-9][0-9]*$`), "must be <subject>/<goal>/<n>");

export const ENTRY_DATA = {
  observed: z.strictObject({ sensor: Name, key: z.string().min(1), value: Json }),
  "subject.started": z.strictObject({
    policy: Name,
    graph: FlatGraph,
    issue: z.number().int().positive(),
    title: z.string(),
    owner: z.string().min(1),
  }),
  "subject.closed": z.strictObject({ reason: Name }),
  "policy.migrated": z.strictObject({ graph: FlatGraph }),
  "run.planned": z.strictObject({
    run: RunId,
    goal: Name,
    capability: CapabilityRef,
    reason: z.string().min(1),
    rework: z.boolean(),
  }),
  "run.started": z.strictObject({
    run: RunId,
    capability: CapabilityRef,
    harness: z.string().min(1),
    model: z.string().min(1).nullable(),
    runner: z.string().min(1),
    cwd: z.string().min(1),
    versions: Versions,
    /** The skills the run follows (SPEC §6, §10.6); absent in journals written before skills. */
    skills: z
      .array(
        z.strictObject({
          name: Name,
          from: z.enum(["built-in", "repo"]),
          hash: z.string().regex(/^[0-9a-f]{64}$/),
          // `installed`, `referenced`, `inlined`: journals written before D10 (and D8), kept as written
          mode: z.enum(["plugin", "named", "installed", "referenced", "inlined"]),
        }),
      )
      .optional(),
  }),
  "run.crashed": z.strictObject({ run: RunId }),
  "run.stopped": z.strictObject({ run: RunId, reason: z.literal("time") }),
  "run.cost": z.strictObject({ run: RunId, tokens: z.number().int().min(0) }),
  "door.requested": z.strictObject({
    door: Name,
    goal: Name,
    key: DoorKey,
    params: z.record(z.string().min(1), Json),
  }),
  "door.finished": z.strictObject({
    door: Name,
    goal: Name,
    key: DoorKey,
    ok: z.boolean(),
    result: Json,
    replayed: z.boolean(),
    versions: Versions,
  }),
  evidence: z.strictObject({
    goal: Name,
    ok: z.boolean(),
    class: z.enum(["computed", "attested"]),
    versions: Versions,
    product: z.record(z.string().min(1), z.string().min(1)),
    detail: z.record(z.string().min(1), Json),
    run: RunId.optional(),
  }),
  waiting: z.strictObject({ goal: GoalOrEscalation, who: z.enum(["owner", "world"]), versions: Versions }),
  escalated: z.strictObject({ reason: z.string().min(1), goal: Name.optional() }),
  "finding.raised": z.strictObject({ fid: FindingId, blocking: z.boolean(), title: z.string().min(1), diff: DiffId }),
  "finding.resolved": z.strictObject({ fid: FindingId, diff: DiffId }),
  "outcome.recorded": z.strictObject({ outcome: Outcome }),
  "question.asked": z.strictObject({ question: z.string().min(1) }),
  "run.ended": z.strictObject({ status: z.enum(["ok", "waiting", "stuck"]), handoff: z.string().min(1).optional() }),
  decided: z.strictObject({ goal: GoalOrEscalation, verdict: z.enum(["approve", "reject"]), versions: Versions }),
  answered: z.strictObject({ text: z.string().min(1) }),
} as const;

export type EntryKind = keyof typeof ENTRY_DATA;
export const ENTRY_KINDS = Object.keys(ENTRY_DATA) as EntryKind[];
export type EntryData<K extends EntryKind> = z.infer<(typeof ENTRY_DATA)[K]>;

/** Who may write each kind. */
export const ENTRY_AUTHOR: Record<EntryKind, AuthorClass> = {
  observed: "world",
  "subject.started": "runtime",
  "subject.closed": "runtime",
  "policy.migrated": "owner",
  "run.planned": "runtime",
  "run.started": "runtime",
  "run.crashed": "runtime",
  "run.stopped": "runtime",
  "run.cost": "runtime",
  "door.requested": "runtime",
  "door.finished": "runtime",
  evidence: "runtime",
  waiting: "runtime",
  escalated: "runtime",
  "finding.raised": "agent",
  "finding.resolved": "agent",
  "outcome.recorded": "agent",
  "question.asked": "agent",
  "run.ended": "agent",
  decided: "owner",
  answered: "owner",
};

/** Agent kinds only one capability may write (SPEC §6, §10.5). */
export const CAPABILITY_ONLY: Partial<Record<EntryKind, Capability>> = {
  "finding.raised": "judge",
  "finding.resolved": "judge",
  "outcome.recorded": "decider",
};

// Envelope (SPEC §6)

export const Envelope = z.strictObject({
  v: z.literal(1),
  seq: z.number().int().positive(),
  id: z.string().min(1),
  at: z.iso.datetime(),
  subject: SubjectId,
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

export interface ValidateContext {
  /** The capability of the writing run, when the writer knows it (the agent entry point). */
  capability?: Capability;
}

/**
 * Validate one journal entry: envelope, the kind's data, the author class, and the cross-field rules.
 * Pure. Returns the parsed entry or a one-line error.
 */
export function validateEntry(raw: unknown, ctx: ValidateContext = {}): ValidateResult {
  const env = Envelope.safeParse(raw);
  if (!env.success) return { ok: false, error: formatZodError(env.error) };
  const e = env.data;
  const kind = e.kind;
  const data = ENTRY_DATA[kind].safeParse(e.data);
  if (!data.success) return { ok: false, error: `${kind}: data.${formatZodError(data.error)}` };
  const entry = { ...e, data: data.data } as Entry;
  const err = crossFieldError(entry, ctx);
  return err ? { ok: false, error: `${kind}: ${err}` } : { ok: true, entry };
}

function crossFieldError(e: Entry, ctx: ValidateContext): string | null {
  if (e.id !== `${e.subject}:${e.seq}`) return `id must be ${e.subject}:${e.seq}`;
  if (e.cause !== undefined && e.cause >= e.seq) return "cause must be an earlier seq";

  const cls = authorClass(e.author);
  const required = ENTRY_AUTHOR[e.kind];
  if (cls !== required) return `author must be ${required === "agent" ? "agent:<run>" : required}, not ${e.author}`;

  const aRun = authorRun(e.author);
  if (aRun !== null) {
    if (subjectOfRun(aRun) !== e.subject) return `author run ${aRun} is not of ${e.subject}`;
    if (e.run !== undefined && e.run !== aRun) return `run must equal the author's run ${aRun}`;
  }
  if (e.run !== undefined && subjectOfRun(e.run) !== e.subject) return `run ${e.run} is not of ${e.subject}`;
  const dataRun = (e.data as { run?: unknown }).run;
  if (typeof dataRun === "string" && subjectOfRun(dataRun) !== e.subject) {
    return `data.run ${dataRun} is not of ${e.subject}`;
  }

  const only = CAPABILITY_ONLY[e.kind];
  if (only && ctx.capability !== undefined && ctx.capability !== only) {
    return `only a ${only} may write ${e.kind}, not a ${ctx.capability}`;
  }

  switch (e.kind) {
    case "run.ended":
      if (e.data.status === "stuck" && e.note === undefined) return "a stuck run needs a note";
      break;
    case "decided":
      if (e.data.verdict === "reject" && e.note === undefined) return "a rejection needs a note";
      break;
    case "outcome.recorded":
      if (e.note === undefined) return "an outcome needs a note";
      break;
    case "door.requested":
    case "door.finished":
      if (!e.data.key.startsWith(`${e.subject}/${e.data.goal}/`)) {
        return `key must be ${e.subject}/${e.data.goal}/<n>`;
      }
      break;
    case "evidence":
      if (e.data.class === "attested" && e.data.run === undefined) return "attested evidence names its run";
      break;
    case "waiting":
      if (e.data.goal === "escalation" && e.data.who !== "owner") return "an escalation waits for the owner";
      break;
  }
  return null;
}
