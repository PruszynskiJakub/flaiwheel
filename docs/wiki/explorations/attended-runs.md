# Attended runs

Status: proposed, not built. Planned as Part 6 of the prototype, after the five parts in `docs/prototype/SPEC.md`.

**`presence` moves to the crew** in [goal-policies.md](goal-policies.md) §6: roles go away there, and presence is about how a capability runs. Everything else here stands.

## Question

Should flaiwheel support runs where the owner sits beside the agent, and how much should it own to do that?

## Answer

Yes, through a thin `attend` path. Not through pane management.

- **Why attended runs matter.** Some roles need a person present: the planner's interview that turns a vague issue into a spec (norn shipped `norn-interview` and `norn-qa-person` for this); taking over a story at escalation; and watching runs while learning what agents do.
- **What to avoid.** norn's Herdr panes and cockpit took 38 commits, were removed and then brought back, and were never proven against a real Herdr. The cost came from owning a multiplexer, panes, dialog detection and a cockpit, not from attended runs themselves.

## Design

An attended run is the same run, started in the owner's own terminal.

```
$ flaiwheel status
is-7  story  planner run ready (attended)  →  flaiwheel attend is-7

$ flaiwheel attend is-7
# opens an interactive `claude` in the story worktree,
# with the brief as its first message and FLAIWHEEL_RUN set
```

- **Policy field.** Each role gets `presence: attended | headless | either`. Example: planner `attended`; implementer and reviewer `headless`.
- **No auto-launch.** The kernel plans the run as usual. For an attended role, the runtime writes `notify: run ready, flaiwheel attend <subject>` and waits. Waiting costs nothing.
- **Same interface.** Inside the session, the agent and the owner use the same `read` and `record` commands. The run ends with `record end`. Closing the terminal without an end records `run.crashed`, as for any run.
- **Same guards.** A person beside the run changes nothing at the exits. Publish still requires the check at HEAD, the review and the gates. A reviewer's blocking finding still blocks.
- **Takeover.** `flaiwheel attend <subject> --role implementer` while escalation is open. Approving escalation with "attend" plans an attended run.
- **No multiplexer.** Herdr or tmux users run `flaiwheel attend` in a pane of their choice.

## Known limit

In an attended run the owner holds their own shell and could push around the doors. The doors guarantee what flaiwheel records and publishes; they don't police a person. The owner stays accountable for their own actions.

## Work for Part 6

1. SPEC section: the `presence` field, the "run ready, waiting for presence" state, the `attend` command, takeover at escalation.
2. CLI: `flaiwheel attend <subject> [--role r]`; `status` shows attended runs that are ready.
3. Harness: an interactive mode that runs `claude` in the foreground with stdio inherited (command construction unit-tested), and a foreground mode of the scripted harness.
4. Kernel: plan attended runs without launching them; escalation approval with `then: attend`.
5. Golden scenarios: `attended-planner` (the planner waits for presence, `attend` drives it through the scripted harness, and the story continues headless), and `attended-takeover` at escalation.
