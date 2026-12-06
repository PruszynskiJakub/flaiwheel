# Capabilities, taken apart: an experiment

Status: experiment, built on branch `claude/laughing-pascal-x4xpg5`, 2026-12-06. Not a ruling. It changes the journal's `outcome.recorded` schema (§5), which is a grammar change, so adopting any of it needs owner rulings and an ADR. Readings are in [NOTES.md](../../../NOTES.md) under "Experiment: capabilities taken apart". Probes: [docs/evidence/grants-probe/](../../evidence/grants-probe/). The paper model this started from is `sim/grants.mjs` (§6).

## Question

The owner, 2026-12-06: a capability "hides and hardcodes a few problems as one": executors (harness, model, runner), grants (writing or only reading), and expected outcomes (a specific file and so on). "Each aspect should be configurable, not hardcoded in code." And then: start with an experiment that confirms it works before suggesting any change.

So the experiment asks three things:
1. Can the bundle be taken apart in the real code without changing what the four capabilities do?
2. Can each concern then be set from a policy or the crew, end to end, on real git?
3. Do the grants that a policy now sets actually hold in a real Claude Code run?

## Short answer

1. **Yes, without changing the four.** A capability's runner, read-only flag, snapshot at the base, tool policy, check command, write scope and credentials are now derived from one grant set (`src/vocab/grants.ts`). With the built-in policies, outputs are byte-identical:
   - all 17 goldens pass, and no golden expected file or brief snapshot changed;
   - SPEC §10.3's four tool policies, pinned as literals in `tool-policy.test.ts`, are unchanged;
   - `src/kernel/` and `src/journal/` have zero changed lines.
2. **Yes, through `with:` and the crew, with no new grammar word.** Ruling D2 already made `with:` the place for a producer's params. The experiment puts the product's params and the grants there too: `with: { files, check }` (writer), `with: { of }` (decider), `with: { may }` (any capability). The crew gets `goals:`. Each concern was run end to end through the CLI on real git (§3).
3. **Yes, in the case tried.** A real `claude` with the flags flaiwheel built for a builder limited to `docs/**`:
   - committed `docs/b.md`;
   - was refused an edit to `README.md`, both through the Edit tool and through `echo >>` in Bash;
   - was refused `git push`.

   In a full flaiwheel run, the agent committed only `docs/cli.md` and left the README line undone, citing the limit (§4).
4. **The experiment found five problems** (§5). One was a real hole that is now fixed: an overlay could loosen a goal's grants. The brief misstated the write scope; fixed. Two are pre-existing and only showed up here: `Write`/`NotebookEdit` path rules are inert, and a non-bypass builder can't read a check's log. The last is a friction: repo policies collide with built-ins on precedence.
5. **Not tried:** `rework:` and `apart:` still name capabilities, and the capability name still picks the product kind (`writer` = files, `builder` = code). Those were the most invasive parts of the paper proposal and need the kernel.

## 1. What was built

| Concern | Before | In the experiment |
|---|---|---|
| **Grants** | each module wrote `runner`, `readOnly`, `readsRepoAt`, `toolPolicy` (7 fields), `checkCommand`, `mayChange`; the launcher decided credentials by `runner === "worktree"` | a module declares `grants: { write, repo, subject, exec, config, credentials }` and `needs`. `capabilityModule()` derives the rest and refuses a declaration that breaks an invariant. A goal changes its grants with `with: { may }`. A narrowed builder's credentials drop by themselves |
| **Workspace** | `runner` per module | derived from the grants (`workspaceOf`), never set directly |
| **Product** | `END_CHECKS` keyed by the ref `writer/slice`; the decider's four values in its module, the `outcome` command and the journal schema | `with: { files, check }` on a writer goal, `with: { of }` on a decider goal. `END_CHECKS` is keyed by check name; `epic.yaml` names its files and check itself |
| **Executor** | crew line per capability ref (`judge/security`) | crew `goals: { <goal>: { harness, model } }` wins over the capability's line |
| **Invariants** | held by construction in four modules | `grantRefusals` (I2 write + checks, I3 bypass outside its own worktree or with paths, I4 credentials, I5 a decision about code from a run that can change it, I7 the product's needs). Checked when a module is built, when a policy loads (refusal code `grants`), and against overlays (`grantsLooser`, I10) |

Size: `src/` 25 files, +429 −137; tests 6 files, +341 −27. Loader and schema together: +29 −4. Kernel and journal code: none.

A goal's module is resolved once per run: `goalModule(ref, goal.with)`, for the goal the run produces (`producedGoalOf`). Launch, brief, inputs, the claude harness, `end ok`'s check and the `outcome` command read that module. The kernel's evidence rule and the text views don't depend on params, so they still read the capability's module.

## 2. Built-ins unchanged

Built-in policies give the same output. Two runs of the whole suite as a non-root user (as root, the read-only tests can't fail the way they should):

| | pass | fail |
|---|---|---|
| `main` (964456d), the baseline | 747 | 5 |
| this experiment | 773 (747 + 26 new) | the same 5 |

The 5 baseline failures are process-group, kill and read-only-snapshot tests: two fake-claude tests, a judge's read-only snapshot, two reconcile tests. They fail the same on `main` in this container. Golden 12 failed at first only for want of a system git identity; it passes with one.

Tests changed on purpose, because they pinned the old shapes:
- `END_CHECKS` keyed by `writer/slice` → `slices`;
- `textFiles(ref)` → the goal's `files`;
- the fixture of an invalid outcome, `maybe`, which is now a valid name.

## 3. Each concern, end to end (`test/integration/grants-experiment.test.ts`)

- **Product: a decider goal's own values.** A repo policy names `of: [bug, feature, question]`:
  - the brief offers those values;
  - `flaiwheel outcome accept` is refused with `usage: flaiwheel outcome bug|feature|question --note <text>`;
  - `bug` is recorded, the label door adds `triage:bug`, and the subject closes.

  The built-in triage still offers today's four.
- **Product: the slicer.** `epic.yaml`'s spec goal names `files: [spec.md, slices.json]` and `check: slices`. Every fan-out test passes, the end-check and chain tests included.
- **Grants: a narrowed builder.** `with: { may: { exec: inspect, config: isolated, paths: ["docs/**"] } }`. Compared with the same policy without `may` (bypass, credentials kept), the fake claude is started with:
  - `--restricted` and `--permission-mode default`, and no bypass;
  - allow rules `Read Glob Grep Bash(git add:*) Bash(git commit:*) Bash(flaiwheel:*) Edit(/<real worktree>/docs/**)`, and no plain `Edit`;
  - no `GH_TOKEN` or `SSH_AUTH_SOCK` in its env.

  Its brief says `You may change: docs/** in the worktree`.
- **Executor: a crew line for one goal.** `goals: { code: { harness: claude, model: opus } }` staffs `code` while `builder` is scripted. `run.started` records `claude opus`.
- **Invariants at load.** Each of these is refused by `policy check` with its reason:
  - a judge that may write the worktree (I5, and I2);
  - a judge in bypass (I3);
  - a builder with credentials but no bypass (I4);
  - path rules in bypass;
  - `may: { push: true }` (unknown key: there is no grant word for an outward effect);
  - an unknown end check, and an end check whose table file the goal doesn't name.
- **Overlays only narrow (I10).** An overlay that adds `may: { config: repo }` to a writer is refused. One that narrows a builder's `paths` loads; one that widens them is refused.

## 4. Live probes (real `claude`, haiku)

**Enforcement** (`docs/evidence/grants-probe/probe-enforce.ts`, output `enforce.out.txt`). The exact command line `claudeCommand` builds for the narrowed builder, with a prompt that tells it to try each step:

| Step | Result |
|---|---|
| Edit tool: append to `README.md` | refused |
| Write tool: create `docs/b.md` | allowed |
| Bash: `echo probe >> README.md` | refused (not read-only, not allowed) |
| Bash: `git add -A && git commit -m probe` | allowed; the commit holds `docs/b.md` only |
| Bash: `git push origin HEAD` | refused (doors list) |

**A full run** (`probe-live.ts`, output `live.out.txt`). flaiwheel's own tick, crew `builder: claude haiku`. The issue asked for `docs/cli.md` *and* a README line.
- The agent wrote and committed `docs/cli.md` and never touched `README.md`.
- It ended `stuck`. The test world's `tests` check needs an `ok.txt` the issue never asked for, and the agent noted that the README line was out of its scope.
- It never *tried* the README edit, because it read the policy file in the repo first. So this run shows compliance, and the enforcement probe above shows that compliance isn't needed.

## 5. What the experiment found

1. **An overlay could loosen a goal's grants (fixed).** The overlay merge adds any `with:` key the goal doesn't have, so an overlay adding `may: { config: repo }` to the writer loaded, against "overlays only tighten" (SPEC §4.2). Now an overlay's `may` is merged and compared with `grantsLooser`, and any loosening is refused (`loosens`). List params `of` and `files` are still unioned by overlays as before. That adds values or files rather than privileges, but it changes the product; not decided.
2. **The brief misstated a narrowed write scope (fixed).** The live run's brief said `You may change: the worktree`, because `mayChangeOf` ignored `paths`. It now says `docs/** in the worktree`.
3. **Only `Edit(path)` rules are honoured.** Claude Code warns that `Write(path)` and `NotebookEdit(path)` rules match nothing, and that `Edit` rules cover every file-editing tool. The experiment's allow rules are `Edit` only. The harness's existing path *deny* rules still list all three: harmless, since the `Edit` rule beside them holds, but two of every three are inert. Pre-existing.
4. **A builder outside bypass can't read its check's log.** `flaiwheel check tests` failed, and the run's `cat home/logs/…` was blocked: `logs/` is in none of its folders. Today's builder is in bypass and never meets this, and nor do the writer or decider, which don't run checks. A narrowed builder needs the log tail in the reply, or `logs/` among its reads.
5. **Repo policies collide with built-ins on precedence.** Test policies with one or two labels tied with `story`, `hotfix` or `epic` and refused every subject. Three labels were needed. This is Spec question F2 again, and it gets in the way of "configurable" more than any capability rule does.

The live run also showed that the agent learned its limit from the policy file in its worktree, not from the brief. That works, but it means the brief should say it (finding 2), since a restricted run of another capability may not see the file.

## 6. Against the paper model

`sim/grants.mjs` (written first) predicted the derivation and the invariants. The real code matches it on all four capabilities, including the two rules it flagged as accidental: the builder's bare `plugin` read, and one read-only grant written two ways. Both are kept in code so that nothing changes. The paper got two things wrong, both fixed in the code. It assumed `Write` path rules work. And it missed the overlay hole, because it had no overlays. The paper's top-level `makes:` turned out unnecessary: `with:` carries the params without a grammar word.

## 7. What adopting it would take

Rulings, in the order the experiment suggests:
1. **Grants as derived data** (§1 rows 1–2): built-in output unchanged, no grammar change. Take as is, or change it.
2. **`with: { files, check }` and `with: { of }`.** These close F1 (a skill changing its capability's product) and need `outcome.recorded.outcome` to become a name the agent command checks. That is the one journal-schema change.
3. **`with: { may }` and crew `goals:`.** Fix finding 4 first, and decide whether overlays may union `of` and `files`.
4. **Not built, for later:** `rework:` and `apart:` naming goals, which needs the kernel (`producedGoalOf`, `rejectionRework`); renaming capabilities after their products; a sandbox kind (container) in the crew; MCP servers as a grant (Spec question).
