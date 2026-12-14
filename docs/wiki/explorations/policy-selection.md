# How an issue picks its policy

Status: **mostly settled; one call open.** Written 2026-12-04, before the SPEC v1 rebuild. Most of its questions now have answers in SPEC; the open one is how "more specific" is decided. Cases for the proposal below are runnable: [sim/match.mjs](sim/match.mjs) (`bun docs/wiki/explorations/sim/match.mjs`; it also plays the rejected start rule of the first draft, in git history).

## What was asked, and where it was answered

| Question | Answer now |
|---|---|
| Is a tie found at load? | Yes. The loader refuses two `starts` that can match one issue with the same specificity, naming an issue that matches both (SPEC §4.2; `src/loader/load.ts`). |
| One journal per issue: can triage and then a story run on one issue? | No. A closed journal never starts again, whatever its labels; open a new issue (R16, [rebuild-rulings.md](../decisions/rebuild-rulings.md)). Issue ids stay `issue-<n>`. |
| When is an issue matched again? | Never once its journal exists: labels changed on an open issue are only `observed` (SPEC §12). |
| Can a home replace or drop a built-in? | Replace, by a home policy with its name, started from `flaiwheel policy copy` (S12, [goal-syntax.md](../decisions/goal-syntax.md)). |
| A person closes the issue mid-flight | The issue closes `withdrawn` (R18). |
| Closed issues | Only open issues are listed (R11, SPEC §12). |
| Policy-level `if:` | Gone (S10). |
| Seeing it | `flaiwheel policy match <issue>` (SPEC §11). |

## Open: counting labels or implication

SPEC §4.2 ranks matching policies by how many labels each `starts` lists ("more labels beats fewer"); `assignee` doesn't count (`specificity` in `src/vocab/starts/issue.ts`). The proposal here: policy A is more specific than B when A's constraints include all of B's, so every issue A matches, B matches too. Two overlapping policies where neither includes the other are refused at load unless a policy for exactly their union exists.

- **For:** the winner always narrows the loser, so an issue never starts a policy whose constraints it only partly shares. Under counting, any policy with more labels wins even when the sets are unrelated.
- **Against:** labels that vary independently need a policy for each overlap.
- **Evidence so far:** flaiwheel's own `release` policy needs three labels (`flaiwheel`, `release`, `version`), because with two it would tie `hotfix`'s two at load ([release.md](../release.md)). Under implication, `{flaiwheel, release}` and `{flaiwheel, hotfix}` would still overlap and need a union policy or narrowing, so neither rule makes this case free.

Revisit if real homes hit many overlaps.
