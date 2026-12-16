# Writing a policy

A policy is a checklist flaiwheel keeps ticked for one issue. Each line of the checklist is a **goal**: a thing that must be true ("the tests pass", "the owner approved the spec", "the PR is open"). flaiwheel looks at the list, finds a goal that isn't ticked and whose prerequisites are, and does what makes it true. When something changes (new code, main moved), the goals that depended on it come unticked and are done again. When a `done` goal holds, the policy is **finished**: the issue stays open and idle until you give it another policy or close it.

This page is the how-to; the loader's tests (`test/unit/loader.test.ts`) are the exact contract, and [GLOSSARY](../GLOSSARY.md) defines the words.

## Where policies live

- **Built-ins** ship with flaiwheel: `story` (spec → code → review → PR → merged), `hotfix` (`story` without the spec), `triage` (answer an issue with one comment). `flaiwheel policy explain story` prints one.
- **Your own** live in the home repo, `.flaiwheel/policies/<name>.yaml`, one complete policy per file.
- To change a built-in, copy it and edit the copy: `flaiwheel policy copy story` (same name: it replaces `story` in this repo) or `flaiwheel policy copy story --as docs` (a new policy beside it).

## Handing an issue to a policy

Labels on the tracker say which issues flaiwheel takes and which policy each runs. flaiwheel reads them on every tick and never writes them.

- **Visible.** flaiwheel sees only open issues labelled `flaiwheel`. Any other issue is never touched.
- **Runs.** A visible issue runs when it is assigned to the owner and has exactly one **policy label**, `policy:<name>` (`policy:story`, `policy:hotfix`, `policy:triage` or a policy of yours). There is no default: an issue with no policy label runs nothing.
- **Idle.** A visible issue that runs nothing is idle: unassigned, with no policy label, with two, with one that names no policy, or with its policy finished. Nothing escalates while it is idle. Two policy labels, or a name that is no policy, wait for you in `waiting.md`. Assigning it again, or putting the label right, makes it run again; a live run stops when it goes idle. `flaiwheel status` lists every visible issue with its state.
- **Finished.** When a `done` goal holds, the policy is finished and the issue stays open and idle (`status`: `finished <done goal> · idle`).
- **Swap.** Changing the policy label, at any time, swaps the issue to the other policy: a live run stops, the new policy's graph is pinned, and everything already true carries over by goal name. So `triage` then `policy:story` on the same issue keeps the answer, and a policy whose `done` already holds finishes at once. A swap starts the rework count and the wait clocks again, and answers an open escalation.
- **Closed.** Closing the issue, or removing `flaiwheel`, takes it off the list: it closes with the done goal that holds as its reason (`merged`, when its PR's `Closes #<n>.` closed it), else `withdrawn`. A closed issue never runs again.

## The one rule about `$`

A word with a `$` is **flaiwheel's**; a bare word is **yours** (a file, a goal, a check, an executor, a login).

| `$` word | Where | Means |
|---|---|---|
| `$code` | `make:` | commits on the issue's branch |
| `$findings` | `make:` | a review's list of problems (`findings.json`) |
| `$open-pr` | `act:` | push the branch and open (or update) a draft PR |
| `$update-branch` | `act:` | merge main into the branch and push |
| `$mark-ready` | `act:` | mark the PR ready for review (undone back to draft when something under it stops holding) |
| `$comment` | `act:` | post one comment on the issue |
| `$pr-merged` | `wait-for:` | the PR is merged |
| `$pr-comments-resolved` | `wait-for:` | every review comment on the PR is resolved |
| `$pr-ci-passed` | `wait-for:` | every CI run on the PR's head commit passed (none yet: still waiting) |
| `$change` | `redo-when:` | the code's change (its diff) changed; a clean merge of main doesn't count |
| `$files` | `redo-when:` | the code's files changed, a merge of main included |
| `$main` | `redo-when:` | the base (`main`) moved |
| `$branch` | `redo-when:` | the branch got a new commit |
| `$owner` | `ask:` | the repo owner from `repo.yaml`, who approves; an issue runs only while it is assigned to the owner |

`act: open-pr` without the `$` is refused with `write act: $open-pr`.

## A policy file

```yaml
policy: docs                                          # its name: an issue labelled policy:docs runs it
goals:                                                # the checklist
  draft:    { make: draft.md, by: writer }
  approved: { ask: $owner, requires: [draft], redo-when: draft }
  posted:   { act: $comment, requires: [approved], redo-when: draft }
done: [posted]                                        # the policy is finished when any of these holds
limits: { rework: 1, time: 30m, wait: 3d }            # optional
```

| Key | Required | Value |
|---|---|---|
| `policy` | yes | a kebab name (`docs`, `quick-fix`) |
| `goals` | yes | the goals, by name; the order you write them only breaks ties |
| `done` | yes | goal names; the policy is finished when one holds |
| `limits` | no | `rework` (how many times failures may send work back, then it escalates to you), `time` (per AI run: `30m`, `1h`), `wait` (how long to wait for you or the world before escalating: `3d`) |

Any other key is refused, with the list of allowed keys. A file that still has `starts:` is refused with `starts: is gone; label the issue policy:<name>`: the issue's label, not the policy, says which policy runs (above).

## A goal: one verb

Every goal has exactly one of these five.

| Verb | Kind | Who makes it true | Example |
|---|---|---|---|
| `make:` + `by:` | AI goal | an AI run, under the executor `by:` names | `code: { make: $code, by: coder }` |
| `run:` | check | flaiwheel runs a command from `repo.yaml` `checks:` | `tests: { run: tests }` |
| `act:` | action | flaiwheel does something outside | `pr: { act: $open-pr }` |
| `wait-for:` | wait | the world | `merged: { wait-for: $pr-merged }` |
| `ask:` | approval | you, with `flaiwheel approve` / `reject` | `spec-approved: { ask: $owner }` |

**`make:`** takes `$code`, `$findings`, file names, or a list (`make: [$code, notes.md]`); never `$code` with `$findings`. `by:` names an executor from `repo.yaml` (`coder`, `reviewer`, `writer` in the built-ins).

## A goal: the other fields

| Field | On | Says | Example |
|---|---|---|---|
| `requires` | any | which goals must hold first. Order only. | `requires: [tests]` |
| `redo-when` | any | when this goal stops counting and is done again (below) | `redo-when: $change` |
| `if-fails` | any | which AI goal is sent back to fix it when this one fails | `if-fails: code` |
| `description` | any | text for people, shown by `policy explain` and `status` | `description: "the owner reads the migrations"` |
| `skills` | AI goals | skills the run is pointed at | `skills: [flaiwheel-review]` |
| `do` | AI goals | extra instructions, quoted in the run's brief | `do: "keep the public API unchanged"` |
| `with` | actions | the action's parameters | `with: { forbid: [secret, internal] }` (`$open-pr` only) |

Nothing is inferred: if a goal is redone when another goal changes, it must also `require` it, and flaiwheel tells you what to add.

## `redo-when`: when a goal comes unticked

Each kind of goal allows only some values. Where it has one sensible answer you may leave the field out; `policy explain` prints what it means.

| Goal | `redo-when:` may be | Left out means |
|---|---|---|
| `run:` (check) | `$files` only | `$files`: tests rerun on any change of the files, a merge of main too |
| `act: $update-branch` | `[$main, $files]` only | `[$main, $files]` |
| `act: $open-pr` | `$branch`, plus at most one file goal (the PR body) | `$branch` |
| `act: $comment` | exactly one file goal (the text posted) | refused: say which |
| `act: $mark-ready` | goal names, or nothing | nothing |
| `wait-for:` | nothing | nothing |
| `ask:` | `$change` and/or file goals (not `$files`: you approve a change or a text) | refused: say what you approve |
| `make: $findings` | `$change` only | `$change`: a review is redone when the change changes |
| `make: <files>` | `$change` and/or file goals and approvals | nothing: never redone |
| `make: $code` | approvals and file goals | nothing |

`$change` vs `$files`: a clean merge of main keeps `$change` (your change is the same) but changes `$files` (the files are not). So the tests rerun after main moves, while the review and your approval of the change hold.

## What flaiwheel refuses

`flaiwheel policy check` runs every rule and prints each problem with its file and goal. Besides the tables above:

- a goal with no verb or two;
- a goal about the code (`redo-when:` with `$change`, `$files` or `$branch`, or `make: $findings`) that doesn't require a `make: $code` goal;
- a goal named in `redo-when:` that isn't required, directly or through others;
- an `if-fails:` that names anything but a `make: $code` goal or an AI goal named in the failing goal's `redo-when:`;
- a name that points nowhere, a cycle in `requires:`, a goal no `done` goal reaches;
- an unknown action, wait, check or `with:` key; a `by:` name `repo.yaml` doesn't define when it has no `default` executor either;
- an `ask:` other than `$owner`; a `starts:` key.

It also warns, without refusing, when two policies use one goal name for a different verb or a different `make:` output: a swap between them would carry that goal's evidence over by name.

## Recipes

Start each from a copy: `flaiwheel policy copy story`, then edit `.flaiwheel/policies/story.yaml` and run `flaiwheel policy check`.

**Ask yourself one more question before the PR goes ready**: add the approval and make `ready` require it.

```yaml
  migration-approved: { ask: $owner, requires: [code], redo-when: $change, description: "check the database migrations" }
  ready:              { act: $mark-ready, requires: [ready-approved, up-to-date, comments, migration-approved] }
```

You are asked after the tests, review and PR body hold (people last), and again only if the change changes.

**Add a lint check**: add it under `repo.yaml`'s `checks:` (`lint: bun run lint`), then:

```yaml
  lint:   { run: lint, requires: [code], if-fails: code }
  review: { make: $findings, by: reviewer, requires: [tests, lint], redo-when: $change, if-fails: code, skills: [flaiwheel-review] }
```

**Wait for CI before the PR goes ready**: add the wait and make `ready` require it.

```yaml
  ci:    { wait-for: $pr-ci-passed, requires: [pr], if-fails: code }
  ready: { act: $mark-ready, requires: [ready-approved, up-to-date, comments, ci] }
```

A failed run sends the code back with its log tail. A ready PR whose CI goes red returns to draft. Your CI must run on draft PRs: until a run reports on the PR's head, flaiwheel keeps waiting.

**Use another AI for the code**: add an executor under `repo.yaml`'s `executors:` (`opus-coder: { harness: claude, model: opus }`) and change `by:`:

```yaml
  code: { make: $code, by: opus-coder, requires: [spec-approved], redo-when: spec-approved, skills: [flaiwheel-build] }
```

**Keep words out of the PR**: `pr: { act: $open-pr, requires: [description], redo-when: [description, $branch], if-fails: code, with: { forbid: [acme-internal] } }`.

**A policy of your own for some issues**: `flaiwheel policy copy story --as docs`, edit its goals, and label those issues `policy:docs`.

## Commands

| Command | Does |
|---|---|
| `flaiwheel policy copy <name> [--as <new>]` | write a built-in into `.flaiwheel/policies/` to edit |
| `flaiwheel policy check` | check every policy; warn when a built-in you copied has changed since, with a diff |
| `flaiwheel policy explain <policy>` | the checklist as a table, with the `redo-when` defaults filled in |
| `flaiwheel policy match <issue>` | what the issue's labels and assignee say: `-> <policy>`, `idle (<reason>)` or `not visible: no flaiwheel label` |
| `flaiwheel policy migrate <issue>` | move a running issue onto its policy's file as it is now (it keeps the graph it was pinned with otherwise) |
