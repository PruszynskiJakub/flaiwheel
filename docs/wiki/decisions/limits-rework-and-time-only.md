# Limits: rework, time and wait

Status: decided by the owner. Where main is behind [SPEC.md](../../SPEC.md): [NOTES.md](../../../NOTES.md), "Code behind SPEC".

## Decision

flaiwheel limits work with exactly three things, set per policy in `limits:`. Past any of them, the issue escalates to the owner.

- **Rework:** the number of rework rounds per issue.
- **Time:** wall-clock time per run. Past it, the runtime stops the run (`run.stopped { reason: "time" }`).
- **Wait:** how long a goal may wait on the world or a person (an observe or approve goal).

There is no token or spend limit. `run.cost` is information only; no decision reads it.

## Why

- flaiwheel runs on developers' AI subscriptions, not per-token API billing, so tokens are not the cost that matters. Time is: a run that goes on and on is stuck, and it holds the issue's one live run.
- Token counts differ by harness, and some harnesses don't report them reliably. A limit built on them would be uneven across executors.
- Without a wait limit, a goal nothing makes true, such as `pr-merged`, waits forever and silently.
- flywheel reached the same conclusion: "Only two things limit work: a wall-clock cap per run … and the rework limit. There is no cap on the number of runs and no spend cap." (FLYWHEEL.md)

## Consequence for harnesses

A synchronous harness (the scripted one) blocks the tick, so the reconciler can't stop it from outside: the launcher kills its process group at the deadline and records `run.stopped time`. A detached harness (claude) is stopped by the reconciler on the next tick.
