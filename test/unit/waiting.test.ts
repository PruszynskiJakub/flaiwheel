/**
 * `waiting.md`'s owner lines (SPEC §12 step 6, issue #7): an owner `approve` wait names the open notes; a question
 * or an escalation line is unchanged. Journals built by hand.
 */
import { describe, expect, test } from "bun:test";
import { waitingItems } from "../../src/runtime/waiting.ts";
import { validateEntry, type Author, type Entry, type EntryKind } from "../../src/schema/index.ts";
import { storyGraph } from "../helpers/kernel-sim.ts";

const H = "b".repeat(64);
const DIFF = "d".repeat(40);

function journal(findings: boolean[], question = false): Entry[] {
  const entries: Entry[] = [];
  const add = (kind: EntryKind, author: Author, data: unknown, opts: { run?: string; cause?: number } = {}) => {
    const seq = entries.length + 1;
    const r = validateEntry({ v: 2, seq, id: `issue-1:${seq}`, at: "2026-12-04T10:00:00.000Z", issue: "issue-1", author, kind, data, ...opts });
    if (!r.ok) throw new Error(`invalid ${kind}: ${r.error}`);
    entries.push(r.entry);
    return seq;
  };
  const g = storyGraph();
  add("issue.started", "runtime", { policy: g.policy, graph: g, number: 1, title: "t", owner: "you" });
  const run = "issue-1-r1";
  add("run.planned", "runtime", { run, goal: "spec", reason: "due, never produced", rework: false });
  add("run.started", "runtime", { run, goal: "spec", executor: "writer", harness: "scripted", model: null, workspace: "copy", cwd: "/c", versions: {} });
  findings.forEach((blocking, i) => add("finding.raised", `agent:${run}`, { fid: `F${i + 1}`, blocking, title: `f${i + 1}`, diff: DIFF }, { run }));
  const ended = add("run.ended", `agent:${run}`, { status: "ok", files: { "spec.md": "a".repeat(64) } }, { run });
  add("evidence", "runtime", { goal: "spec", ok: true, versions: {}, version: { text: H }, detail: {}, run }, { cause: ended });
  add("waiting", "runtime", { goal: "spec-approved", who: "owner", versions: { spec: H } });
  if (question) {
    add("run.planned", "runtime", { run: "issue-1-r2", goal: "code", reason: "due", rework: false });
    add("run.started", "runtime", { run: "issue-1-r2", goal: "code", executor: "coder", harness: "scripted", model: null, workspace: "worktree", cwd: "/w", versions: {} });
    add("question.asked", "agent:issue-1-r2", { question: "Which?" }, { run: "issue-1-r2" });
    add("run.ended", "agent:issue-1-r2", { status: "waiting" }, { run: "issue-1-r2" });
  }
  return entries;
}

const texts = (entries: Entry[]) => waitingItems("issue-1", entries).owner.map((i) => i.text);

describe("waiting.md: an owner approval names the open notes", () => {
  test("2 open notes: the approve line carries the count and where to read them", () => {
    expect(texts(journal([false, false]))).toEqual([
      `issue-1 spec-approved · spec ${H} · 2 open notes: flaiwheel status issue-1 -> flaiwheel approve issue-1 spec-approved`,
    ]);
  });

  test("no open finding, or only a blocking one: the line is unchanged", () => {
    const plain = `issue-1 spec-approved · spec ${H} -> flaiwheel approve issue-1 spec-approved`;
    expect(texts(journal([]))).toEqual([plain]);
    expect(texts(journal([true]))).toEqual([plain]);
  });

  test("a question line carries no notes count", () => {
    const q = texts(journal([false], true)).find((t) => t.includes("question"));
    expect(q).toBe('issue-1 question from issue-1-r2: "Which?" -> flaiwheel answer issue-1 <text>');
  });
});
