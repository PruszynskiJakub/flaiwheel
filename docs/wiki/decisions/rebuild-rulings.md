# Rulings from the SPEC v1 rebuild

Status: decided by the owner, 2026-12-07. Each settles a question the rebuild on `rebuild/spec-v1` raised in [NOTES.md](../../../NOTES.md). All are in [SPEC.md](../../SPEC.md) or [GOLDENS.md](../../GOLDENS.md) now.

| # | Ruling | Why |
|---|---|---|
| R1 | A `done` goal that is not off closes the issue when its own evidence holds at its current versions, even if a goal it needs no longer holds (SPEC §7.1, §7.3 step 1). | Merging the PR moves the base, which makes `up-to-date` stale. Without this, a merged issue would never close. |
| R2 | `flaiwheel init` writes no `.gitignore` line (SPEC §11). | The state lives outside the home (§13), so there is nothing to ignore. |
| R3 | The scripted harness's k-th run of a goal, counted over every issue of the state, plays script k (SPEC §10.3). | GOLDENS 10 runs `answer` on two issues and expects issue #2's run to play script 2. One count is also the simplest. |
| R4 | GOLDENS 7's `code` run 2 writes `NEWLINE.md` in the worktree (32 bytes) before `commit "fix F1"`, shown in the transcript. | Its other `write` goes to `out/`, outside the worktree, so the paper's commit was empty and T2/D2 could not exist. |
| R5 | Each `answered` answers the newest question still open when it was written (SPEC §6). | `answered { text }` named no question, and §7.4 allows more than one open. The newest is the one the owner just read; no new field is needed. |
| R6 | `flaiwheel init` writes `executors: { default: { harness: claude } }` (SPEC §11). | A fresh home must run: built-in policies name `coder`, `reviewer` and `writer`, which fall back to `default`. |
| R7 | With several delivered files, the runtime computes §5's combined hash from the run's `out/` when it records the evidence (SPEC §5, §7.4). | The kernel does no IO, so it can't hash; one file's hash is already in `run.ended.files`. |
