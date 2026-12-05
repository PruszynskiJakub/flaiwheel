import { describe, expect, test } from "bun:test";
import {
  compareSubjects,
  RunId,
  SubjectId,
  subjectOfRun,
  CAPABILITY_ONLY,
  ENTRY_AUTHOR,
  ENTRY_KINDS,
  validateEntry,
  type Author,
  type EntryKind,
} from "../../src/schema/index.ts";
import { envelope, INVALID_DATA, VALID } from "../helpers/fixtures.ts";

const AUTHORS: Record<string, Author> = {
  runtime: "runtime",
  world: "world",
  owner: "owner",
  agent: "agent:issue-1-r1",
};

describe("every kind of SPEC §6", () => {
  test("the kind list is exactly the spec's", () => {
    expect<string[]>([...ENTRY_KINDS].sort()).toEqual(
      [
        "observed", "subject.started", "subject.closed", "policy.migrated", "run.planned", "run.started",
        "run.crashed", "run.stopped", "run.cost", "door.requested", "door.finished", "evidence", "waiting",
        "escalated", "finding.raised", "finding.resolved", "outcome.recorded", "question.asked", "run.ended",
        "decided", "answered",
      ].sort(),
    );
  });

  for (const kind of ENTRY_KINDS) {
    describe(kind, () => {
      test("valid example passes", () => {
        const r = validateEntry(envelope(kind));
        if (!r.ok) throw new Error(r.error);
        expect(r.entry.kind).toBe(kind);
      });

      test("invalid data fails", () => {
        const r = validateEntry(envelope(kind, { data: INVALID_DATA[kind] }));
        expect(r.ok).toBe(false);
      });

      test("an unknown data key fails", () => {
        const data = { ...(VALID[kind].data as object), surprise: 1 };
        expect(validateEntry(envelope(kind, { data })).ok).toBe(false);
      });

      test(`only ${ENTRY_AUTHOR[kind]} may write it`, () => {
        for (const [cls, author] of Object.entries(AUTHORS)) {
          // keep agent entries' run consistent with the author
          const r = validateEntry(envelope(kind, { author }));
          if (cls === ENTRY_AUTHOR[kind]) {
            if (!r.ok) throw new Error(`${author}: ${r.error}`);
          } else {
            expect(r.ok).toBe(false);
            if (!r.ok) expect(r.error).toContain("author must be");
          }
        }
      });
    });
  }
});

describe("envelope", () => {
  test("unknown envelope key fails", () => {
    expect(validateEntry(envelope("answered", { extra: true })).ok).toBe(false);
  });
  test("id must be subject:seq", () => {
    const r = validateEntry(envelope("answered", { id: "issue-1:4" }));
    expect(r.ok).toBe(false);
  });
  test("v must be 1", () => {
    expect(validateEntry(envelope("answered", { v: 2 })).ok).toBe(false);
  });
  test("subject must be issue-<n>", () => {
    expect(validateEntry(envelope("answered", { subject: "is-1", id: "is-1:3" })).ok).toBe(false);
  });
  test("unknown kind fails", () => {
    expect(validateEntry(envelope("answered", { kind: "want.publish" })).ok).toBe(false);
  });
  test("at must be an ISO time", () => {
    expect(validateEntry(envelope("answered", { at: "yesterday" })).ok).toBe(false);
  });
  test("cause must be earlier", () => {
    expect(validateEntry(envelope("answered", { cause: 2 })).ok).toBe(true);
    expect(validateEntry(envelope("answered", { cause: 3 })).ok).toBe(false);
  });
  test("malformed agent author fails", () => {
    expect(validateEntry(envelope("run.ended", { author: "agent:" })).ok).toBe(false);
    expect(validateEntry(envelope("run.ended", { author: "agent:is-1-r1" })).ok).toBe(false);
    expect(validateEntry(envelope("run.ended", { author: "planner" })).ok).toBe(false);
  });
  test("an agent author's run belongs to the subject", () => {
    const r = validateEntry(envelope("run.ended", { author: "agent:issue-2-r1" }));
    expect(r.ok).toBe(false);
  });
  test("envelope run must equal the agent author's run", () => {
    expect(validateEntry(envelope("run.ended", { run: "issue-1-r1" })).ok).toBe(true);
    expect(validateEntry(envelope("run.ended", { run: "issue-1-r2" })).ok).toBe(false);
  });
  test("a data run of another subject fails", () => {
    const data = { run: "issue-2-r1" };
    expect(validateEntry(envelope("run.crashed", { data })).ok).toBe(false);
  });
});

describe("child subject ids (fan-out: issue-<n>-<slice>)", () => {
  test("issue-1-s1 is a SubjectId", () => {
    expect(SubjectId.safeParse("issue-1-s1").success).toBe(true);
    expect(SubjectId.safeParse("issue-12-api2").success).toBe(true);
    expect(SubjectId.safeParse("issue-1-r").success).toBe(true); // `r` alone is not r<digits>
    expect(SubjectId.safeParse("issue-1-r2b").success).toBe(true);
  });
  test("issue-1-r2 refused as a subject", () => {
    expect(SubjectId.safeParse("issue-1-r2").success).toBe(false);
    expect(SubjectId.safeParse("issue-1-r10").success).toBe(false);
  });
  test("issue-1-s1-r3 parses to subject issue-1-s1", () => {
    expect(RunId.safeParse("issue-1-s1-r3").success).toBe(true);
    expect(subjectOfRun("issue-1-s1-r3")).toBe("issue-1-s1");
    expect(RunId.safeParse("issue-1-r2-r3").success).toBe(false);
    expect(validateEntry(envelope("answered", { subject: "issue-1-s1", id: "issue-1-s1:3" })).ok).toBe(true);
    const run = { subject: "issue-1-s1", id: "issue-1-s1:3", author: "agent:issue-1-s1-r1", run: "issue-1-s1-r1" };
    expect(validateEntry(envelope("run.ended", run)).ok).toBe(true);
    expect(validateEntry(envelope("run.ended", { ...run, author: "agent:issue-1-r1", run: "issue-1-r1" })).ok).toBe(false);
  });
  test("issue-1/s1 and issue-1-S1 and issue-1-s1/../x refused", () => {
    for (const bad of ["issue-1/s1", "issue-1-S1", "issue-1-s1/../x", "issue-1-1s", "issue-1-s-1", "issue-1-"]) {
      expect(SubjectId.safeParse(bad).success).toBe(false);
    }
  });
  test("subject order: issue number, parent first, slices in natural order", () => {
    const ids = ["issue-2", "issue-1-s10", "issue-1-s2", "issue-1", "issue-1-s1"];
    expect(ids.sort(compareSubjects)).toEqual(["issue-1", "issue-1-s1", "issue-1-s2", "issue-1-s10", "issue-2"]);
  });
});

describe("cross-field rules", () => {
  test("run.ended stuck needs a note", () => {
    const stuck = { status: "stuck" };
    const r = validateEntry(envelope("run.ended", { data: stuck }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("stuck run needs a note");
    expect(validateEntry(envelope("run.ended", { data: stuck, note: "cannot reproduce" })).ok).toBe(true);
  });
  test("run.ended waiting and ok need no note", () => {
    expect(validateEntry(envelope("run.ended", { data: { status: "waiting" } })).ok).toBe(true);
    expect(validateEntry(envelope("run.ended", { data: { status: "ok", handoff: "h.md" } })).ok).toBe(true);
  });
  test("decided reject needs a note", () => {
    const data = { goal: "escalation", verdict: "reject", versions: {} };
    expect(validateEntry(envelope("decided", { data })).ok).toBe(false);
    expect(validateEntry(envelope("decided", { data, note: "not worth it" })).ok).toBe(true);
  });
  test("outcome.recorded needs a note", () => {
    const e = envelope("outcome.recorded");
    delete e.note;
    expect(validateEntry(e).ok).toBe(false);
  });
  test("door key must be <subject>/<goal>/<n>", () => {
    const base = VALID["door.requested"].data as Record<string, unknown>;
    expect(validateEntry(envelope("door.requested", { data: { ...base, key: "issue-1/review/1" } })).ok).toBe(false);
    expect(validateEntry(envelope("door.requested", { data: { ...base, key: "issue-2/pr/1" } })).ok).toBe(false);
    expect(validateEntry(envelope("door.requested", { data: { ...base, key: "issue-1/pr/2" } })).ok).toBe(true);
  });
  test("attested evidence names its run", () => {
    const base = VALID.evidence.data as Record<string, unknown>;
    expect(validateEntry(envelope("evidence", { data: { ...base, class: "attested" } })).ok).toBe(false);
    expect(validateEntry(envelope("evidence", { data: { ...base, class: "attested", run: "issue-1-r2" } })).ok).toBe(true);
    // a check asked by an agent: computed, with a run
    expect(validateEntry(envelope("evidence", { data: { ...base, run: "issue-1-r2" } })).ok).toBe(true);
  });
  test("an escalation waits for the owner", () => {
    const data = { goal: "escalation", who: "world", versions: {} };
    expect(validateEntry(envelope("waiting", { data })).ok).toBe(false);
    expect(validateEntry(envelope("waiting", { data: { ...data, who: "owner" } })).ok).toBe(true);
  });
});

describe("capability-only agent kinds", () => {
  test("the map is the spec's", () => {
    expect(CAPABILITY_ONLY).toEqual({ "finding.raised": "judge", "finding.resolved": "judge", "outcome.recorded": "decider" });
  });
  for (const [kind, only] of Object.entries(CAPABILITY_ONLY) as [EntryKind, string][]) {
    test(`${kind}: only a ${only}`, () => {
      for (const cap of ["writer", "builder", "judge", "decider"] as const) {
        const r = validateEntry(envelope(kind), { capability: cap });
        expect(r.ok).toBe(cap === only);
      }
    });
  }
  test("other agent kinds are open to any capability", () => {
    for (const cap of ["writer", "builder", "judge", "decider"] as const) {
      expect(validateEntry(envelope("question.asked"), { capability: cap }).ok).toBe(true);
      expect(validateEntry(envelope("run.ended"), { capability: cap }).ok).toBe(true);
    }
  });
});
