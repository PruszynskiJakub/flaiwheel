# Notes

What is open: what isn't confirmed live, known limits, questions, and owner rulings not yet in an ADR. One bullet each. Settled rulings live in ADRs under [docs/wiki/decisions/](docs/wiki/decisions/); readings the build took, in [readings.md](docs/wiki/decisions/readings.md).

## Not confirmed, not covered

All 23 goldens match their paper with no tolerated line. Open:

- **Several delivered files.** §5's combined hash over several files is computed by the runtime at settle (`needsTextHash`, ruling R7 in [rebuild-rulings.md](docs/wiki/decisions/rebuild-rulings.md)). Unit tests cover the kernel move and the hash; no built-in goal delivers more than one file, so no e2e test or golden runs the runtime path.
- **GitHub, not confirmed live** (rulings R10–R12, and [policy-labels.md](docs/wiki/decisions/policy-labels.md) L1 for listing by the `flaiwheel` label): the github tracker and forge are tested only against the fake gh (`test/helpers/fake-gh.ts`), through the CLI in `test/e2e/github-home.test.ts`. Unchecked against real `gh`: its wording for a missing issue or PR (matched: `Could not resolve to an issue or pull request`, `Could not resolve to a PullRequest|no pull requests found`), whether `issue list --json comments` gives every comment of a long thread, and whether GitHub keeps bodies byte for byte (the comment replay ignores trailing whitespace and CRLF; the PR body's marker sits last, so a trimmed end can't hide it). For CI (ruling C5): that `PullRequest.commits(last: 1) { nodes { commit { oid statusCheckRollup { contexts(first: 100, after:) { pageInfo … } } } } }` with `CheckRun { name status conclusion detailsUrl databaseId checkSuite { workflowRun { databaseId event workflow { name } } } }` and `StatusContext { context state targetUrl }` is GitHub's schema as read; that a check run's `databaseId` is its Actions job id (what `gh run view --job <id> --log-failed` and `gh api repos/<repo>/actions/jobs/<id>/logs` take) and grows with each re-run; that `--job` without a run id works; that `--log-failed` refuses while the run is in progress and the jobs API serves a completed job's log then (gh following its redirect); and that a re-run stays in the rollup beside its first attempt (flaiwheel keeps the newest per name, workflow and event, as `gh pr checks` does; two check runs of one name in different workflows both count, and share one log file).
- **A run's TMPDIR is a default, not a wall** ([runs-skills-briefs.md](docs/wiki/decisions/runs-skills-briefs.md) R2). `runs/<run>/tmp/` and the brief's rule steer temp files into the state; writing through an interpreter (e.g. `python3`) goes around the file tools' path rules, as issue-3's run showed. A known best-effort limit; nothing enforces more.
- **Not confirmed live.** Whether claude's `--disallowedTools` denies hold under `--dangerously-skip-permissions` waits for a live run.
- **CI wait, not used by this home** ([ci-wait.md](docs/wiki/decisions/ci-wait.md)): `$pr-ci-passed` is built and played by GOLDENS 19, but its GitHub read is checked only against the fake gh (above), and flaiwheel's own home adds `ci` to copies of `story` and `hotfix` only once a release carries the entry (C7, landing step 4; 0.3.1 predates it).

- **Known limits.** An issue closed on GitHub whose PR was merged by hand while `merged` was never read (blocked since before ready) closes `withdrawn`, not `merged`, and its worktree is kept with a note. A review thread's replies past the 30th are dropped without a marker. The github forge's reads are cached for one tick and don't see GitHub changes made during it. `mark-ready` on a draft is two `gh` calls, the key (`gh pr edit`) then `gh pr ready`, not one.
- **Cost, not measured or bounded.** A mid-size coder run took 1.5M tokens in live run 6, writers about 150k, mostly loading the user's environment; the disk cost of a copy per run is unmeasured.
- **Integration tests are slow under load** (issue-9): git and gh are spawned per call. A faster in-process fake gh would remove the cause of `SPAWNING`.

## Questions

None open.


## Rulings

Settled rulings live in their ADRs, listed in [docs/wiki/index.md](docs/wiki/index.md). Below: rulings not yet in an ADR.

- **Owner, 2026-12-19, on what a rework round is** (leaflet dogfooding; COMPLAINTS 12, 13, 14, 23, 24, 28). Goes against [limits-rework-and-time-only.md](docs/wiki/decisions/limits-rework-and-time-only.md) as read so far, where every rework run counts. `limits.rework` counts only failures of the issue's own work. These no longer count:
  - **a merge conflict** with a moved base: the run that resolves it is not counted. So that a loop still ends, a second conflict at the same base sha counts;
  - **a person's PR comment**: the run that answers it is not counted;
  - **a CI failure, once per head**: the first failed CI result on a head has its failed jobs run again without a rework; a second failure on the same head counts;
  - **a CI job cancelled** (by a person or by its timeout): it is not a failure of the issue's code; it is run again once, as above, and a second cancel on the same head escalates instead of reworking.
  Whether a failure counts is said by the vocabulary entry that observed it; the kernel stays free of action and wait names.
- **Owner, 2026-12-19, on owner signals that must not be lost**:
  - **A rejection rides along.** An owner's rejection whose rework has not run yet is not dropped when another failure (a conflict, a CI failure) plans a run of the same goal first: that run's `rework.md` carries the rejection's note too, and the approval is not asked again at a version that run did not answer.
  - **A PR a person closed is not replaced.** When the issue's PR was closed without merging by someone other than flaiwheel, flaiwheel does not open a new PR: it escalates to the owner with who closed it and their last comment. Approving the escalation opens a PR again; rejecting it closes the issue `abandoned`.
- **Owner, 2026-12-15, on words** (GLOSSARY): "issue", never "story", for a piece of work; `story` names only the built-in and the branch prefix (taken into GLOSSARY and README). The `redo-when:` word for the base sha is `$base`, not `$main` (not landed: POLICIES, GOLDENS, GLOSSARY, `src/`, `test/` still say `$main`; a pinned graph in an open journal names `$main`, and S13 says no migration, so it lands with a release note like 0.3.1's). `GoalSort` is named **sort** in GLOSSARY.
