# How an issue picks its policy

Status: proposed, not built. Written 2026-12-04 against [docs/SPEC.md](../../SPEC.md); still open. Fan-out's ruling F2 (overlapping built-ins, [fanout.md](fanout.md)) is the same question; main answers it for now with an `except:` param on the `issue` trigger. Cases are runnable: [sim/match.mjs](sim/match.mjs) (`bun docs/wiki/explorations/sim/match.mjs`).

## Question

v1 says two things about picking a policy. §4.2: "when several policies' `starts` match an issue, the most specific wins (more labels beats fewer). A tie is a load error." §12: "a new issue matching a policy starts a subject". What's missing before this can be built?

## What's missing

1. **"More labels" isn't a rule for the matchers v1 has.** `starts.issue` combines `labels`, `assignee` and `unlabelled`, and it's unclear whether `assignee` counts. A repo `docs: { labels: [flaiwheel, docs] }` and the built-in `story: { labels: [flaiwheel], assignee: owner }` both have two constraints. An issue labelled `flaiwheel, docs` and assigned to the owner matches both. Which wins?
2. **A tie can't always be found at load.** `epic { flaiwheel, epic }` and `hotfix { flaiwheel, hotfix }` both count two labels and look disjoint until an issue has all three labels. Then the tie shows up during a tick, which "a tie is a load error" promised wouldn't happen.
3. **One subject per issue, ever.** The subject id is `issue-<n>`, and the prototype took its dedupe (`issue:<n>:seen`) with it. So triage and then a story on the same issue can't happen: golden 10's `triage:accept` goes nowhere, and if the owner adds `flaiwheel` afterwards, the story would also be `issue-1`. The goal-policy model's own test case "chain rounds (triage → fix)" can't be written.
4. **Nothing says when an issue is matched again.** Level-triggered intake with no dedupe would loop: a merged story whose issue stays open and labelled would match again. With the prototype's dedupe, an abandoned story can never be retried.
5. **Repo policies and built-ins.** "Built-ins are always there." Can a repo replace `story`, or turn off `triage`? A repo policy with the same matcher as a built-in would be a tie, so a repo can't override a built-in by matching alone.
6. **Changes after the start.** Labels added mid-flight (`hotfix` on a running story), the issue closed by a person, the policy's `if:`. Pinning covers the graph, but not whether the policy itself is still the right one.
7. **Closed issues.** The prototype matched only open issues. v1 doesn't say.

## Proposal

### 1. What a matcher means

A matcher is a set of constraints, and all of them must hold:

| Constraint | Holds when |
|---|---|
| `labels: [a, b]` | the issue has every listed label (and may have others) |
| `assignee: owner` | the issue is assigned to `repo.yaml` `owner` |
| `unlabelled: true` | the issue has no labels at all |

Only open issues are matched. Nothing else is read at match time: not the body, and not paths or size, which don't exist before code does.

### 2. Which policy wins: implication, not counting

Policy A is **more specific** than B when A's constraints include all of B's, so every issue A matches, B matches too. The winner is the one matching policy that is more specific than every other matching policy.

**Load check (`policy check`, and a load error):** for every two issue-triggered policies,
- the same constraints: error;
- one includes the other: fine (hotfix ⊃ story);
- no issue can match both (`unlabelled` against any label): fine;
- otherwise they overlap and neither is more specific. Then a policy whose constraints are exactly the union must exist, or the load fails with the issue that would be ambiguous:

```
hotfix and epic both match an issue with {assignee:owner, label:epic, label:flaiwheel, label:hotfix}
and neither is more specific: write a policy for that, or narrow one of them
```

With this check, every issue has at most one winner (the matching policies are closed under union, so a most specific one exists). That makes "a tie is a load error" true. The simulator checks it over every label combination.

The v1 built-ins pass: `hotfix` includes `story`, and `triage` can't overlap either.

**The cost:** labels that vary independently need a policy for each overlap. A repo `docs { flaiwheel, docs }` overlaps both `story` (it lacks `assignee`) and `hotfix`. The fix is usually to narrow it (`assignee: owner`), and the remaining overlap is a three-line `extends`. That's the price of being able to say which policy runs. Counting can't give that, and a priority field would be a new grammar word.

### 3. When a subject starts

- **One open subject per issue.** While one is open, nothing else starts for that issue.
- **Each policy runs at most once per issue.** A closed `story-7` doesn't start again because the issue is still labelled. `flaiwheel restart <issue> [--policy p]` (an owner entry) allows one more run.
- So triage and then story works. `triage-7` closes and labels `triage:accept`. Once the owner adds `flaiwheel` and assigns it, the next tick starts `story-7`. And nothing loops.
- **Subject ids become `<policy>-<n>`** (`story-7`, `triage-7`, `story-7.2` after a restart, and later `epic-7-s2` for slices). This replaces `issue-<n>`. Every golden's ids change.

### 4. Repo policies and built-ins

- A repo file with a built-in's `policy:` name replaces that built-in whole, and `explain` names the file.
- A repo that doesn't want `triage` writes `policy: triage` with no `starts`. That makes it a base, which never matches. No new word is needed.
- `pr-delivery` can be extended but not replaced: its goal names are the public API overlays hook into.

### 5. After the start

- **The policy is pinned with the graph.** A label change on an open subject writes `observed`, as today. If the issue now picks a different policy, `status` and `waiting.md` say so (`issue #7 now matches hotfix; story-7 is pinned`). Nothing switches by itself. To switch: `flaiwheel abandon story-7`, then `flaiwheel restart 7 --policy hotfix`. (`abandon` is also needed for fan-out and for a story with a bad spec; see [fanout.md](fanout.md), F4.)
- **The issue is closed by a person while its subject is open:** the subject closes `abandoned` and a live run is stopped, unless a `done` goal holds. A merge whose PR says "Closes #7" closes the issue and the subject in the same tick; `done` is checked first.
- **Policy-level `if:`** is evaluated once, on the winner, at start. False closes the subject `skipped`; it doesn't fall through to the next policy. For an issue trigger, a predicate that needs a diff (`paths`, `only-paths`, `size`) is a load error in a policy-level `if:`: at start there's no diff to read.

### 6. Seeing it

`flaiwheel policy match <issue>` prints each issue-triggered policy with ✓/✗ per constraint, the winner and why, and whether a subject would start:

```
$ flaiwheel policy match 7
issue #7 "Refund ledger"  open · labels flaiwheel, hotfix · assignee you
  story   ✓ label flaiwheel  ✓ assignee owner
  hotfix  ✓ label flaiwheel  ✓ label hotfix  ✓ assignee owner      ← wins: includes story
  triage  ✗ unlabelled
would start: hotfix-7
```

`waiting.md` gains one line per near miss, meaning an open issue labelled `flaiwheel` that matches no policy (`issue #3: assignee someone-else, story needs owner`). Golden 10's issue #3 would show up there instead of being ignored without a word.

## Changes to docs/v1

- SPEC §2: subject id `<policy>-<n>`.
- SPEC §4.2: replace the precedence sentence with sections 1 and 2 above; add the overlap check to the load refusals.
- SPEC §4.2: section 4's replace-by-name rule.
- SPEC §11: owner commands `restart` and `abandon`. `policy match` output as above.
- SPEC §12, Observe: open issues only; the start rule of section 3; label changes on open subjects and closed issues as in section 5; near misses in `waiting.md`.
- GOLDENS: rename ids. New: `triage-then-story` (golden 10's issue #1 is labelled `flaiwheel` and assigned after triage; `story-1` starts), `story-no-rematch` (after the merge the issue stays labelled; ticks print `nothing to do`), `policy-overlap-refused` (a repo `docs` policy without an assignee: the load fails with the ambiguous issue).

## Open calls

- **Strict overlap check versus a priority field.** The proposal is strict. Revisit if real repos hit many overlaps.
- **Should triage's `accept` hand over by itself** (the `label` door also adds `flaiwheel` and assigns the owner)? The proposal says no: accepting an issue isn't the same as scheduling it, and the owner does that.
- **Should a person closing the issue abandon the subject?** Or should it escalate instead, so the owner can keep a PR they still want?
