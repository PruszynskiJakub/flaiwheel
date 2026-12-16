# flaiwheel knowledge

Everything known about flaiwheel lives in this repo. Read in this order.

New here? Start with [GLOSSARY.md](../../GLOSSARY.md): every word flaiwheel uses, defined once, the model behind them, and the old names not to use. To write a policy, read [../POLICIES.md](../POLICIES.md): the grammar, each `$` word, the `redo-when` rules and recipes.

## The contract

- The tests and the scenarios in `test/golden/scenarios/` pin what flaiwheel does; [../SPEC.md](../SPEC.md) is retired, a list of stubs naming those tests.
- [../GOLDENS.md](../GOLDENS.md): the expected behaviour, as 23 scenarios on paper, played by `test/golden/` ([README](../../test/golden/README.md)).
- [../../NOTES.md](../../NOTES.md): what is open: not confirmed live, known limits, questions, rulings not yet in an ADR.

## Decisions

- [decisions/docs-layout.md](decisions/docs-layout.md): (2026-12-15) where each kind of knowledge lives: words in GLOSSARY, why in ADRs, behaviour in scenarios and tests, how in self-describing code, orientation in root and nested AGENTS.md. SPEC retired; GOLDENS next.
- [decisions/readings.md](decisions/readings.md): the simplest readings the build took where a ruling left a detail open (each awaits the owner's check), and the live-run lessons that still shape the code.
- [decisions/policy-labels.md](decisions/policy-labels.md): L1–L9 (2026-12-16), a label names the policy and one issue can go through several: the `flaiwheel` label makes an issue visible, one `policy:<name>` label (and the owner's assignment) makes it run; no `starts:`; a person changing the label swaps it, carrying evidence over by goal name; a done goal finishes the policy, not the issue; unassigned or mislabelled is idle; an issue that leaves the list closes with the done goal that holds, else `withdrawn`. Overturns R11, R16 in part, R18 for unassignment, R1's and T1's close, and `starts:` in goal-syntax.md.
- [decisions/goal-syntax.md](decisions/goal-syntax.md): the goal syntax (2026-12-13): one verb per goal (`make:` + `by:`, `run:`, `act:`, `wait-for:`, `ask:`), `requires:` for order and `redo-when:` for staleness with each verb's rule, `if-fails:`, `description:`; no `if:`, `extends` or `without`; built-ins flat, changed by `flaiwheel policy copy`; the words action, wait, approval; journal v2 (`starts:` superseded by policy-labels.md).
- [decisions/goal-policies.md](decisions/goal-policies.md): the goal-policy model and its rulings (versions, pinning, people last, forbidden words; `extends`, customising a built-in and off goals superseded by goal-syntax.md), and the one list of what is not in v1.
- [decisions/goals-and-executors.md](decisions/goals-and-executors.md): `by:` names an executor; an AI goal delivers code, findings or files (now written `make:`, goal-syntax.md); goals that don't commit run in a throwaway copy; a failure sends a named goal back (now `if-fails:`); triage answers with a comment (its close superseded by policy-labels.md); the home, `.flaiwheel/` and state outside every repo.
- [decisions/runs-skills-briefs.md](decisions/runs-skills-briefs.md): briefs by reference, skills as hints, hooks, one tool policy at the harness (never a shell parse), runs as the user.
- [decisions/pr-body.md](decisions/pr-body.md): the `description` goal (in `story` and `hotfix`) writes `pr.md`, the PR body.
- [decisions/limits-rework-and-time-only.md](decisions/limits-rework-and-time-only.md): limits are rework, time and wait; no token or cost limit.
- [decisions/ci-wait.md](decisions/ci-wait.md): C1–C8 (2026-12-14), CI as a wait: `wait-for: $pr-ci-passed` on the PR's head commit, polled; no runs is pending; a failed run reworks with its log tail; a home adds it by `policy copy`.
- [decisions/release-policy.md](decisions/release-policy.md): (2026-12-13, extends R13) the home's `release` policy opens the release PR; the workflow publishes and tags a new `package.json` version on main.
- [decisions/setup.md](decisions/setup.md): R19, a home's `setup:` command runs in every tree flaiwheel prepares (each check's checkout, each run's copy or worktree) before anything runs in it; a failure before a run is said in the brief, before a check fails it.
- [decisions/rebuild-rulings.md](decisions/rebuild-rulings.md): R1–R18 and R20, the rulings the SPEC v1 rebuild and its first live run raised (a done goal closes on its own evidence (superseded: it finishes the policy, policy-labels.md), `init`'s output, the scripted harness's count, GOLDENS 7's script, which question an answer answers, several files' hash, back to draft when a goal `ready` stands on fails (not on a clean base move), `update-branch` over unpushed commits; GitHub tracker and forge through `gh`, issues assigned to the owner (superseded: issues labelled `flaiwheel`, policy-labels.md), review threads as PR comments and their position, the release on GitHub Packages; triage leaves the issue alone, cleanup of worktrees and branches after a merge; an issue that leaves the tracker's list closes withdrawn; superseded for unassignment, which now makes it idle).

## Operating

- [release.md](release.md): how flaiwheel is released to GitHub Packages (ruling R13): the home's `release` policy, the workflow that publishes and tags on a version change on main, and releasing by hand.

## Explorations

Open proposals, not in v1, except where marked closed.

- [explorations/fanout.md](explorations/fanout.md): epics and slices, built as an experiment before the rebuild and left out of it; rulings F2–F6 open. In the old grammar, as is its simulator: `bun docs/wiki/explorations/sim/fanout.mjs`.
- [explorations/plugin-architecture.md](explorations/plugin-architecture.md): a closed core with open edges as packages, compared with the pi coding agent's extensions.
- [explorations/policy-selection.md](explorations/policy-selection.md): how an issue picks its policy; closed by [decisions/policy-labels.md](decisions/policy-labels.md) (a label names it). Its old cases: `bun docs/wiki/explorations/sim/match.mjs`.
- [explorations/always-on-policies.md](explorations/always-on-policies.md): learning and simplification policies (written before the goal syntax).
- [explorations/commit-isolation.md](explorations/commit-isolation.md): the `make: $code` run's worktree and a check's checkout share config, hooks and refs with the home clone, not only its remote; proposes one repository per issue, fetched from, checks in a copy, and distill's file limit as a home check.

## Evidence

[../evidence/](../evidence/): the probes and live run 5 behind the brief, skill and hook rulings in [decisions/runs-skills-briefs.md](decisions/runs-skills-briefs.md); live run 6's findings behind R8 and R9, live run 7's behind R14–R17 and live run 8's behind R18, in [decisions/rebuild-rulings.md](decisions/rebuild-rulings.md).

## The prototype

[../prototype/](../prototype/) is the frozen record of the first build (repo `../flaiwheel-old`, code not migrated): its SPEC, FANOUT, NOTES and five live runs with real claude agents. Read it for technique and lessons, never for names.
