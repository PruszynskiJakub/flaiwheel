/**
 * The comment action over the local tracker (SPEC §8, §4.3 triage): it posts the text of the goal its `redo-when:` names
 * (`comment.md`, delivered to `<state>/runs/<run>/out/`) as one comment on the issue, by flaiwheel; the replay finds
 * a comment with that text, so a crash after posting never posts twice.
 */
import { afterEach, beforeEach, describe, expect, test, setDefaultTimeout } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";
import type { Versions } from "../../src/schema/index.ts";
import type { ActionRequest } from "../../src/vocab/context.io.ts";
import { commentEffect } from "../../src/vocab/actions/comment.io.ts";
import { makeActionWorld, type ActionWorld } from "../helpers/git-repo.ts";
import { SPAWNING } from "../helpers/spawning.ts";

setDefaultTimeout(SPAWNING);

let w: ActionWorld;
beforeEach(() => (w = makeActionWorld({ title: "Crash on start", labels: [] })));
afterEach(() => w.cleanup());

const TEXT = "Thanks: I can reproduce the crash on start. A fix is welcome.\n";
const req = (n: number, versions: Versions = {}): ActionRequest => ({ action: "comment", goal: "comment", key: `issue-1/comment/${n}`, params: {}, versions });

describe("comment (SPEC §8)", () => {
  test("posts comment.md as one comment by flaiwheel; receipt `1 comment`; versions as keyed", async () => {
    w.deliver("answer", "issue-1-r1", "comment.md", TEXT);
    const versions = { answer: "a".repeat(64) };
    expect(await commentEffect.lookup(w.ctx, req(1, versions))).toBeUndefined();
    const out = await commentEffect.effect(w.ctx, req(1, versions));
    expect(out).toEqual({ ok: true, result: { summary: "1 comment", issue: 1 }, versions });
    expect(w.tracker.get(1).comments).toEqual([{ author: "flaiwheel", text: TEXT }]);
    expect(w.tracker.get(1).labels).toEqual([]);
  });

  test("replay: a comment with that text is found, so nothing is posted twice", async () => {
    w.deliver("answer", "issue-1-r1", "comment.md", TEXT);
    await commentEffect.effect(w.ctx, req(1));
    const again = await commentEffect.lookup(w.ctx, req(1));
    expect(again).toEqual({ ok: true, result: { summary: "1 comment", issue: 1 }, versions: {} });
    expect(w.tracker.get(1).comments).toHaveLength(1);
  });

  test("another comment, or the same words with other text around them, is not the receipt", async () => {
    w.deliver("answer", "issue-1-r1", "comment.md", TEXT);
    w.tracker.comment(1, `> ${TEXT}`, "someone");
    w.tracker.comment(1, "first!", "someone");
    expect(await commentEffect.lookup(w.ctx, req(1))).toBeUndefined();
  });

  test("the text is the run's whose evidence the action is keyed on", async () => {
    w.deliver("answer", "issue-1-r1", "comment.md", "first\n");
    const first = new Bun.CryptoHasher("sha256").update("first\n").digest("hex");
    w.deliver("answer", "issue-1-r2", "comment.md", "second\n");
    await commentEffect.effect(w.ctx, req(1, { answer: first }));
    expect(w.tracker.get(1).comments.map((c) => c.text)).toEqual(["first\n"]);
  });

  test("no delivered text: the lookup misses and the effect fails, posting nothing", async () => {
    expect(await commentEffect.lookup(w.ctx, req(1))).toBeUndefined();
    expect(await commentEffect.effect(w.ctx, req(1))).toMatchObject({ ok: false, result: { error: "no delivered text to post for comment" } });
    w.deliver("answer", "issue-1-r1", "comment.md", TEXT);
    rmSync(join(w.ctx.paths.run("issue-1-r1").out, "comment.md"));
    expect((await commentEffect.effect(w.ctx, req(2))).ok).toBe(false);
    expect(w.tracker.get(1).comments).toEqual([]);
  });
});
