# Limits: rework and time only

Status: decided 2026-12-03. Applied to the prototype spec and code on 2026-12-03. Amended 2026-12-04 by [goal-policies.md](goal-policies.md): a third limit, **wait**, below. The prototype keeps two.

## Decision

flaiwheel limits work with exactly two things:

- **Rework:** the number of rework rounds per story (default 2). Reaching it opens the escalation gate.
- **Time:** wall-clock seconds per run (`runSeconds`). Past it, the runtime stops the run (`run.stopped { reason: "time" }`) and the escalation gate opens.

- **Wait** (added 2026-12-04): how long a goal may wait on the world or a person (an `observe` or `approve` goal), per policy (`limits.wait`). Past it, the escalation gate opens. Without it, a condition nothing produces, such as `pr.merged`, waits forever and silently.

There is no token or spend budget.

## Why

- flaiwheel runs on developers' AI subscriptions, not per-token API billing, so tokens are not the cost that matters. Time is: a run that goes on and on is stuck, and it holds the story's one live run.
- Token counts differ by harness (claude, pi), and some harnesses don't report them reliably. A limit built on them would be uneven across harnesses.
- flywheel reached the same conclusion: "Only two things limit work: a wall-clock cap per run … and the rework limit. There is no cap on the number of runs and no spend cap." (FLYWHEEL.md)

## What changes in the prototype

1. SPEC: remove `limits.tokens` from config and policies; remove `run.stopped` reason `budget`, so only `time` remains; drop the budget step from reconcile; the brief shows the time limit and rework count.
2. Code: delete the token limit and the `tokens` step of the scripted harness. `run.cost` may stay as information only; no decision reads it.
3. Golden: replace `story-budget-stop` with `story-time-stop`. The scripted agent sleeps past a short `runSeconds` (for example 2 s), the reconciler stops it, and escalation opens. The harness needs a `{ "sleep": ms }` step.
4. Unit tests: remove the budget cases and add time-stop cases.
5. A synchronous harness (the scripted one) blocks the tick, so the reconciler can't stop it from the outside. The launcher has to enforce `runSeconds` itself: kill the child at the deadline and record `run.stopped time`. A detached harness (claude) is stopped by the reconciler on the next tick.
