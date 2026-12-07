# flaiwheel knowledge

Everything known about flaiwheel lives in this repo. Read in this order.

## The contract

- [../SPEC.md](../SPEC.md): the v1 specification, rewritten 2026-12-07 to one vision (goals-not-capabilities, home-repo). It wins over code, and it is ahead of main.
- [../GOLDENS.md](../GOLDENS.md): the expected behaviour, as 17 scenarios on paper, amended 2026-12-07 to goals-not-capabilities. Ahead of main too: `test/golden/scenarios/` still holds the old model.
- [../../NOTES.md](../../NOTES.md): where main's code is behind the SPEC, readings taken while building, live-run lessons, open spec questions.

## Decisions

- [decisions/goals-not-capabilities.md](decisions/goals-not-capabilities.md): Q4–Q17. `by:` names an executor; a goal delivers `commits: true` and/or files, each with a reader; read goals run in a throwaway copy; `rework:` names a goal; no knobs, no `apart`, no crew file. Decided, SPEC amended; not built.
- [decisions/home-repo.md](decisions/home-repo.md): H1–H18. flaiwheel runs from a home repo with optional nested client repos; the spec decides the repos; state outside every repo; a derived wall. Decided, SPEC amended; not built; per-repo products (H10, H11, H14) need a kernel design.
- [decisions/goal-policies.md](decisions/goal-policies.md): the goal-policy model and calls A–O. Built. Open on purpose: D, I, N, P and the items listed there.
- [decisions/runs-skills-briefs.md](decisions/runs-skills-briefs.md): R1–R4, D1–D10. Briefs by reference, handoffs, hooks, authority at the harness, never a shell parse. Built; several calls superseded by goals-not-capabilities.
- [decisions/pr-body.md](decisions/pr-body.md): P1–P5. pr-delivery's `description` goal writes `pr.md`, the PR body. Built (as `writer/pr`); the new shape is not.
- [decisions/limits-rework-and-time-only.md](decisions/limits-rework-and-time-only.md): limits are rework, time and wait. No token or cost limit. Built.

## Explorations (open proposals)

- [explorations/fanout.md](explorations/fanout.md): epics and slices with zero kernel branches. Built and merged to main as an experiment; outside the contract until rulings F2–F6. Simulator: `bun docs/wiki/explorations/sim/fanout.mjs`.
- [explorations/plugin-architecture.md](explorations/plugin-architecture.md): the five seams closed on `refactor/plugin-seams` (merged), compared with the pi coding agent, and a closed core with open edges as packages. Proposed; needs an ADR.
- [explorations/policy-selection.md](explorations/policy-selection.md): how an issue picks its policy (implication, not counting; one open subject per issue). Proposed. Cases: `bun docs/wiki/explorations/sim/match.mjs`.
- [explorations/always-on-policies.md](explorations/always-on-policies.md): learning and simplification policies. Some owner calls agreed; not in v1.
- [explorations/sim/index.html](explorations/sim/index.html) with `sim/kernel.js`: the interactive kernel simulator of the 2026-12-04 model. `sim/kernel.js`, `sim/index.html` and `sim/fanout.mjs` are written in the old capability words.

## Evidence

[../evidence/](../evidence/): the probes and live run 5 behind rulings D7–D10.

## History: the prototype

[../prototype/](../prototype/) is the frozen record of the first build (repo `../flaiwheel`, code not migrated): its SPEC, FANOUT, NOTES and five live runs with real claude agents. Read it for technique and lessons. Its names (role, planner, gate, seal, ...) are gone: SPEC Appendix A maps each one. Superseded explorations (configurable policies, attended runs, policy-model seams, capability axes, the goal-policies floor) are in git history; what is still open from them is in the decisions above.
