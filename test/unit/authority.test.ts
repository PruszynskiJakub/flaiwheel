/**
 * Authority (SPEC §10.4) as a table: who calls, which command, what the entry point answers. Every refusal is
 * exit 3 with its exact line (GOLDENS 7); an unknown command from the owner is a usage error (exit 2).
 */
import { describe, expect, test } from "bun:test";
import { authorize, callerOf, OWNER_COMMANDS, type Caller } from "../../src/runtime/authority.ts";

const AGENT = ["brief", "status", "why", "check", "question", "end"] as const;
const owner: Caller = { kind: "owner" };
const agent: Caller = { kind: "agent", run: "issue-1-r2" };
const check: Caller = { kind: "check", check: "tests" };
const outside = () => false;
const inside = () => true;

describe("callerOf", () => {
  test("FLAIWHEEL_CHECK wins over FLAIWHEEL_RUN; FLAIWHEEL_RUN makes an agent; else the owner", () => {
    expect(callerOf({ FLAIWHEEL_CHECK: "tests", FLAIWHEEL_RUN: "issue-1-r2" })).toEqual(check);
    expect(callerOf({ FLAIWHEEL_RUN: "issue-1-r2" })).toEqual(agent);
    expect(callerOf({ FLAIWHEEL_RUN: "" })).toEqual(owner);
    expect(callerOf({})).toEqual(owner);
  });
});

describe("authorize", () => {
  const table: Array<[Caller, string, () => boolean, ReturnType<typeof authorize>]> = [
    // the owner
    [owner, "approve", outside, { ok: true }],
    [owner, "init", outside, { ok: true }],
    [owner, "status", outside, { ok: true }],
    [owner, "world", outside, { ok: true }],
    [owner, "end", outside, { ok: false, code: 3, line: "refused: end is an agent command" }],
    [owner, "why", outside, { ok: false, code: 3, line: "refused: why is an agent command" }],
    [owner, "resolve", outside, { ok: false, code: 2, line: "unknown command: resolve" }],
    // the owner's commands from inside a live run's or check's process tree, whatever the env
    [owner, "approve", inside, { ok: false, code: 3, line: "refused: approve is an owner command" }],
    [owner, "status", inside, { ok: false, code: 3, line: "refused: status is an owner command" }],
    [owner, "end", inside, { ok: false, code: 3, line: "refused: end is an agent command" }],
    // an agent
    [agent, "end", outside, { ok: true }],
    [agent, "status", outside, { ok: true }],
    [agent, "approve", outside, { ok: false, code: 3, line: "refused: approve is an owner command" }],
    [agent, "init", outside, { ok: false, code: 3, line: "refused: init is an owner command" }],
    [agent, "world", outside, { ok: false, code: 3, line: "refused: world is an owner command" }],
    [agent, "resolve", outside, { ok: false, code: 3, line: "refused: resolve is not an agent command" }],
    [agent, "finding", outside, { ok: false, code: 3, line: "refused: finding is not an agent command" }],
    [agent, "news", outside, { ok: false, code: 3, line: "refused: news is not an agent command" }],
    // a check: everything
    [check, "end", outside, { ok: false, code: 3, line: "refused: end is not allowed from a check" }],
    [check, "approve", outside, { ok: false, code: 3, line: "refused: approve is not allowed from a check" }],
    [check, "nope", outside, { ok: false, code: 3, line: "refused: nope is not allowed from a check" }],
  ];
  for (const [caller, command, inRun, expected] of table) {
    test(`${caller.kind} ${command}${inRun() ? " (inside a run)" : ""}`, () => {
      expect(authorize(command, caller, AGENT, inRun)).toEqual(expected);
    });
  }

  test("the process tree is asked only for an owner command from the owner", () => {
    let asked = 0;
    const probe = () => (asked++, false);
    authorize("end", agent, AGENT, probe);
    authorize("end", owner, AGENT, probe);
    authorize("approve", check, AGENT, probe);
    expect(asked).toBe(0);
    authorize("tick", owner, AGENT, probe);
    expect(asked).toBe(1);
  });

  test("no command that writes a finding or takes an action is anyone's", () => {
    for (const c of ["finding", "resolve", "outcome", "handoff", "news", "record", "open-pr", "merge"]) {
      expect(AGENT as readonly string[]).not.toContain(c);
      expect(OWNER_COMMANDS as readonly string[]).not.toContain(c);
    }
  });
});
