# Release by policy: the home's `release` policy opens the release PR

Status: decided by the owner, 2026-12-13, extending R13 in [rebuild-rulings.md](rebuild-rulings.md). Proven by 0.3.1 (PR #23, tag `v0.3.1`), the first release that went through it. In [SPEC.md](../../SPEC.md) §14; how to run it in [release.md](../release.md).

## Context

R13 published flaiwheel from a hand-pushed `v*` tag. Writing the version, the notes and `CHANGELOG.md` by hand is work flaiwheel can carry as an issue on its own home. flaiwheel has no action that pushes a tag, and adding one would be a SPEC change.

## Decision

- The home's `.flaiwheel/policies/release.yaml` (labels `flaiwheel`, `release`, `version`) drafts the version and notes (`release.md`, owner-approved), bumps `package.json` and `CHANGELOG.md`, and opens the PR. Three labels, because with two `release` would tie `hotfix`, a load error (SPEC §4.2).
- flaiwheel pushes no tag. The `release` workflow publishes on a push to main whose `package.json` version isn't tagged yet, after typecheck, `test:local` and `test:e2e`, then pushes `v<version>`.
- The manual `v*` tag path stays.

## Rejected

- **A `$tag` action.** A new outward effect for one home's need; the workflow already holds the token.
