# flaiwheel knowledge

Everything known about flaiwheel lives in this repo. Read in this order.

## The contract (what is built)

- [../SPEC.md](../SPEC.md): the v1 specification. It wins over code.
- [../GOLDENS.md](../GOLDENS.md): the expected behaviour, as 17 scenarios.
- [../../NOTES.md](../../NOTES.md): readings taken while building, the owner's rulings in full, live-run findings, golden deviations.

## Decisions

- [decisions/goal-policies.md](decisions/goal-policies.md): the goal-policy model for v1. Calls A–O, and what stays open (D, G, H, I, N, P). Fan-out is built and merged as an experiment, pending rulings F1–F6.
- [decisions/runs-skills-briefs.md](decisions/runs-skills-briefs.md): R1–R4 and D1–D10. Skills by name, the brief as a map of files, handoffs, hooks, tool policy at the harness.
- [decisions/limits-rework-and-time-only.md](decisions/limits-rework-and-time-only.md): limits are rework, time and wait. No token or cost limit.
- [decisions/pr-body.md](decisions/pr-body.md): P1–P5. pr-delivery's `description` goal: the PR body, `pr.md`, written by `writer/pr` under `flaiwheel-pr`.

## Explorations (the design and its reasons)

- [explorations/goal-policies.md](explorations/goal-policies.md): **the floor.** Where an older exploration differs, this one wins.
- [explorations/fanout-goals.md](explorations/fanout-goals.md): epics and slices in the v1 grammar, with no kernel branch. Built as an experiment (next line). Simulator: `bun docs/wiki/explorations/sim/fanout.mjs`.
- [explorations/fanout-experiment.md](explorations/fanout-experiment.md): the fan-out experiment, merged to main (d424928): built on real git, 14 scenarios, zero kernel branches, compared with norn.
- [explorations/plugin-architecture.md](explorations/plugin-architecture.md): the five seams closed on `refactor/plugin-seams` (c1–c5), compared with the pi coding agent's extensions, and a closed core with open edges as packages. Proposed, not built; needs an ADR.
- [explorations/home-repo.md](explorations/home-repo.md): flaiwheel run from a home repo with optional client repos (the softnet pattern): one model, home first; the spec decides the repos; one graph with per-repo products; a derived wall; state outside every repo. Owner rulings taken (NOTES.md, 2026-12-06, the home repo); per-repo products need an ADR. Not built.
- [explorations/capability-axes.md](explorations/capability-axes.md): what a capability bundles (executor, workspace, grant, product, outcome detail, protocol, method, presentation) and which parts should be config. The product kind fixes the grant (13 of 108 combinations valid); outcome detail and narrowing should move to `with:`. Analysis, not built. Simulator: `bun docs/wiki/explorations/sim/capabilities.mjs`.
- [explorations/policy-selection.md](explorations/policy-selection.md): how an issue picks its policy, which v1 leaves underspecified. Proposed. Cases: `bun docs/wiki/explorations/sim/match.mjs`.
- [explorations/always-on-policies.md](explorations/always-on-policies.md): learning and simplification policies. Some owner calls agreed; not in v1.
- [explorations/policy-model-seams.md](explorations/policy-model-seams.md): input to the goal-policy grilling.
- [explorations/configurable-policies.md](explorations/configurable-policies.md), [explorations/attended-runs.md](explorations/attended-runs.md): written against the prototype; superseded where goal-policies differs.
- [explorations/sim/index.html](explorations/sim/index.html): the interactive kernel simulator.

## Evidence

[../evidence/](../evidence/): the probes and live run 5 behind rulings D7–D10, as NOTES.md cites them.

## History: the prototype

[../prototype/](../prototype/) is the frozen record of the first build (repo `../flaiwheel`, code not migrated): its SPEC, FANOUT, NOTES and five live runs with real claude agents. Read it for technique and lessons. Its names (role, planner, gate, seal, ...) are gone: SPEC Appendix A maps each one.
