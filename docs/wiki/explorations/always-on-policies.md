# Always-on policies: learning and simplification

Status: proposed, not in v1 (SPEC §1). Owner calls of 2026-12-04: 2–4 agreed, 1 still open. Written in the words of [goals-not-capabilities.md](../decisions/goals-not-capabilities.md). The first draft, with a week-by-week paper simulation in the prototype's words, is in git history (this file before 2026-12-07).

## Question

Every policy so far starts from an issue. How do goal policies behave for work nobody files?

- **learning:** learn from each merged PR.
- **simplification:** scan the code weekly for things to simplify.

## Short answer

No new grammar. They use `starts` with other triggers, a policy-level `if:`, and modules.

- **Neither publishes code directly.** Learning harvests lessons per merge into the journal; a weekly distill turns recurring ones into one PR through the normal review and owner approval. Simplification files a few issues, which flow through ordinary policies.
- **Most merges cost nothing.** The friction digest (rework, refusals, blocking findings, rejections, crashes, questions) is computed by code from the journal before any run; a smooth merge closes `skipped` with no run.
- **The simulation surfaced risks that need guards:** learning from its own PRs forever, a flood of issues, re-proposing rejected ideas, scanning when nothing changed, piled-up runs after a laptop was off.

## The policies

```yaml
policy: learn
starts: { merged: [story, hotfix, epic], per: source }    # not learn-distill: no loop
if: friction(source)
goals:
  lessons: { by: writer, files: { lessons.json: lessons } }   # a copy; its brief carries the source journal's digest
done: [lessons]
limits: { time: 10m }
```

```yaml
policy: learn-distill
extends: pr-delivery
starts: { every: mon 07:00, per: week, catch-up: once }
if: lessons(recurring: 2)
goals:
  code: { by: coder, commits: true, skills: [distill] }   # AGENTS.md, skills, checks; cites its lessons
limits: { rework: 1, time: 30m }
```

```yaml
policy: simplify
starts: { every: mon 06:00, per: week, catch-up: once }
if: [base-moved, room(issues)]
goals:
  candidates: { by: reviewer, files: { candidates.json: candidates }, on: base, skills: [simplify-scan] }   # a copy at the base
  issues:     { door: file-issues, on: candidates, with: { labels: [simplify], fill-to: 3, skip: [open, rejected] } }
done: [issues]
limits: { time: 30m }
```

`room(issues)` reads the cap from goal `issues`, so it is written once. A dropped candidate isn't queued; if still true next week, the scan finds it again. **Bug hunting** has the same shape plus `repro: { run: repro, on: candidates }` between them, so only bugs that reproduce are filed.

## Guards, each visible in the files

| Risk | Guard |
|---|---|
| learning from its own PRs, forever | `starts.merged` lists sources; `learn-distill` isn't one |
| a flood of issues | `if: room(issues)` + `fill-to` |
| re-proposing rejected ideas | fingerprints on candidates and lessons (open, rejected, published); `skip: [rejected]` |
| scanning when nothing changed | `if: base-moved` |
| piled-up runs after downtime | `catch-up: once`: one subject for the latest period |
| background work starving stories | background priority: where it lives now that the crew is gone is open ([goal-policies.md](../decisions/goal-policies.md)) |
| distill editing product code | open: no narrowing knob exists (Q9), so it must be a check or reader on the diff |
| measuring whether a lesson worked | count friction matching the lesson's fingerprint before and after its PR merges |

## What it needs beyond v1

- Triggers `merged` (with `per: source`) and `every` (with `per`, `catch-up`), journaled as world events keyed by period so replay is idempotent.
- Subjects without an issue; output only through doors that create things, or the journal.
- Cross-subject reads through code-built digests in the brief; agents never parse journals.
- Readers `lessons` and `candidates`; predicates `friction`, `lessons`, `base-moved`, `room`; the `file-issues` door with fingerprints.

## Design calls

1. **Simplification: issues or PRs?** *Open.* Proposal: issues; a weekly PR bundles unrelated changes and gets reviewed badly.
2. **Learning per merge, or only weekly?** *Agreed:* both; cheap harvest per merge, gated publication weekly.
3. **What learning may change.** *Agreed:* AGENTS.md, skills, recipes and checks, never product code; each change cites its evidence; always through a person.
4. **Where lessons live before publication.** In flaiwheel's state (journals), not the repo.
5. **Recurrence threshold 2.** *Agreed for now;* the before/after counts would show if it is wrong.
