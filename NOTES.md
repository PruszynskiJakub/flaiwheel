# Notes

Decisions taken where docs/SPEC.md leaves room. One bullet each.

- `repo.yaml`: only `owner` is required; `base` defaults to `main`, `remote` to `origin`, `tracker` to `{ kind: local, dir: issues }`, `forge` to `{ kind: local }`, `checks` to `{}` (the goldens' repo.yaml has only `owner` and `checks`).
- Producer count: a goal in a policy file must name exactly one producer (it replaces a parent's goal whole); an overlay goal names zero or one (zero tightens an existing goal by name). Both are schema errors; the loader still refuses a flattened goal with none.
- `approve:` accepts only `owner` in v1 (named approvers are out of v1).
- Capabilities are fixed words (`writer|builder|judge|decider`, optionally `/<skill>`) and checked by the schema; door, observation, check and trigger names are checked only as kebab names, and the loader checks them against the registry and `checks`.
- `starts:` is a map with exactly one trigger name; its params are checked by the trigger module, not the file schema.
- `on:` accepts one name or a list; `needs:` only a list. `if:` is a string or a non-empty list of strings (AND); its atoms are parsed by the loader.
- Durations are `<n>s|m|h|d` with n ≥ 1 and no leading zero.
- The pinned flat graph (`subject.started.graph`, `policy.migrated.graph`) is `{ policy, starts?, if? (list), sources, overlays, goals (graph order; each with producer {kind, name}, on, needs, rework?, if? (list), with?, source), done, limits (ms) }`. It carries the policy's `starts` and policy-level `if` so the pin is the whole flattened policy (§4.2), though the policy `if` only matters at start.
- Limits have no defaults: each of `rework`, `time`, `wait` may be absent after flattening (`triage` has no `wait`; a repo policy may have no `limits`), and an absent limit is not enforced (no rework cap, no run timeout, no wait escalation).
- `cause` on the envelope is the seq of an earlier entry of the same journal.
- `run.started.model` is nullable (a scripted run has no model). `evidence.product` is a map of product ids (`{ diff, tree }`, `{ text }`, `{ outcome }`; empty for a check, whose product is the entry itself).
- `outcome.recorded` needs a note and `decided reject` needs a note, like `run.ended stuck` (the CLI makes `--note` mandatory for `outcome` and `reject`).
- Cross-field rules in `validateEntry`: id is `<subject>:<seq>`; an agent author's run, the envelope `run` and any `data.run` belong to the subject; the envelope `run` equals an agent author's run; door keys start `<subject>/<goal>/`; attested evidence names its run; an `escalation` wait is for the owner. Capability-only kinds are checked against the run's capability: the one the writer passes, else the run's `run.planned`/`run.started` in the same journal; on read, against those earlier entries.
- A journal whose last line has no newline is corrupt (a torn write) at that line's seq; nothing is repaired automatically.
- Diff id of an empty diff is `null`. The diff is taken with fixed options (`--no-color --no-ext-diff --no-renames`, `a/`/`b/` prefixes, `--full-index --binary`) so user git config can't change it, and with `--unified=0` (see Spec questions). Git runs with `GIT_CONFIG_NOSYSTEM=1` and `GIT_CONFIG_GLOBAL=/dev/null`, so no user config (signing, hooks, merge settings) changes a run.
- Home paths refuse a subject that is not `issue-<n>` and a run that is not `<subject>-r<k>` before building a path. The journal's directory is fsynced when the journal file is first created.
- Purity: every `.ts` under `src/kernel`, `src/loader` and `src/vocab` is pure unless its name ends in `.io.ts` (a vocab module's IO half). The test follows relative imports transitively, allows only the `zod` package, and allows `Bun.YAML` but no other `Bun.`, `process`, `globalThis`, `performance`, `crypto`, timers, `console`, `import.meta`, clock or randomness. Each of the three roots must exist with at least one file (empty `index.ts` placeholders until chunk 2).

## Spec questions
- §5 Diff id: the literal `git diff <mb> <head> | git patch-id --stable` contradicts "a clean merge of the base keeps it". patch-id hashes context lines, so a clean base merge that edits a line within 3 lines of a branch hunk changes the id (and would make `review`/`ready-approved` stale after `update-branch`). We take the diff with `--unified=0`, which keeps the id across such merges and still changes it on a conflict resolution. Suggest the spec say `git diff --unified=0`.
