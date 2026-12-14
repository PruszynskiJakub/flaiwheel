# Changelog

Each release of `@pruszynskijakub/flaiwheel`, newest first. The `release` policy writes the next entry
([docs/wiki/release.md](docs/wiki/release.md)).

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
