# Changelog

Each release of `@pruszynskijakub/flaiwheel`, newest first. The `release` policy writes the next entry
([docs/wiki/release.md](docs/wiki/release.md)).

## 0.4.0 (2026-12-16)

### Breaking

- A label names the policy ([policy-labels.md](docs/wiki/decisions/policy-labels.md)). flaiwheel sees open issues labelled
  `flaiwheel` (on GitHub, no longer by assignee); one assigned to the owner with exactly one `policy:<name>` label
  runs that policy. `starts:` is gone from the policy grammar, with the label ranking and the tie refusal: a policy
  file that has it is refused. There is no default policy: an issue with no policy label is not triaged.
- A `done` goal finishes the policy, not the issue: the issue stays open and idle until its policy label changes or
  it leaves the list. It closes when it is closed on the tracker or loses `flaiwheel`, with the done goal that holds
  as its reason (`merged` after a merge whose `Closes #<n>.` closed it), else `withdrawn`.
- Unassigning an issue, or removing its policy label, makes it idle (the live run stops) instead of withdrawing it.

### Added

- Swap: changing an issue's policy label moves it onto the other policy, carrying evidence over by goal name; the
  journal records `policy.swapped`. A swap, or a return from idle, starts the rework count and the wait clocks again;
  a swap answers an open escalation.
- `status` lists every visible issue with its state (`idle (<reason>)`, `finished <done goal> · idle`); two policy
  labels, or one naming no policy, wait for the owner in `waiting.md`.
- `policy check` warns when two policies use one goal name for a different verb or output.
- `flaiwheel world merge` closes the local issue its PR body's `Closes #<n>.` names.

### Upgrading from 0.3.1

- Remove the `starts:` line from every policy in `.flaiwheel/policies/`. A copy of a built-in then differs from it
  only where the home changed it; `policy check` warns that the built-in changed until the copy's header is updated.
- Label each issue for flaiwheel `flaiwheel` plus `policy:<name>`, and assign it to the owner.
- There is no upgrade path for issues already running: finish or abandon them on 0.3.1 first.
- A 0.3.1 state folder can't be read by 0.4.0, closed journals included (their pinned graph has `starts`): move the home's state folder aside (`~/.local/state/flaiwheel/<home-id>`) before the first tick.

## 0.3.1 (2026-12-14)

### Added

- The `release` policy (`.flaiwheel/policies/release.yaml`): flaiwheel releases itself. Its release workflow publishes, tags and creates a GitHub Release (its text the CHANGELOG.md section) when a merge to main changes the version.
- CHANGELOG.md, one entry per release.

### Fixed

- Two e2e tests that timed out on a loaded runner get more time.

### Upgrading from 0.2.0

0.3.0 can't read a state written by 0.2.0: the journals pin the old policy format, and there is no migration. Finish or abandon the open issues on 0.2.0, then move the home's state folder aside (`~/.local/state/flaiwheel/<home-id>/`); flaiwheel starts a fresh one.

## 0.3.0 (2026-12-13)

### Breaking

- New goal syntax: one verb per goal (`make:`, `run:`, `act:`, `wait-for:`, `ask:`), with `requires:` and
  `redo-when:`. Policies written for 0.2.0 don't load; copy a built-in again with `flaiwheel policy copy`.
- flaiwheel's own words take a `$`: `act: $open-pr`, `wait-for: $pr-merged`, `redo-when: $change`, `ask: $owner`.

### Added

- [docs/POLICIES.md](docs/POLICIES.md), how to write a policy.
- A ready PR goes back to draft whenever a goal it needs stops holding, a move of main included (R20).
- `setup:` in repo.yaml runs in every tree before anything runs in it (R19).

### Fixed

- Runs and checks get their own TMPDIR inside the state.

## 0.2.0 (2026-12-08)

- GitHub reads are batched. R14–R18: undo only on failure, review thread positions, triaged issues left alone,
  cleanup on a merged close, issues that leave the tracker close withdrawn.

## 0.1.0

- The first release: flaiwheel v1 against SPEC, local and GitHub homes.
