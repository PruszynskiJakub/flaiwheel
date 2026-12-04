# Known differences: 04-story-rework-limit-escalation

## transcript.txt
+ `$ flaiwheel tick`
+ `nothing to do`
+ ``

The paper's steps play `tick ×5` after the approval, but its transcript shows only four working ticks (builder r2,
judge r3, builder r4, judge r5) and goes straight from `issue-1:32 runtime waiting escalation for owner` to
`$ flaiwheel status issue-1`. The program prints the fifth tick's block (`$ flaiwheel tick`, `nothing to do`, and the
blank line after it) in between, as SPEC §12 requires ("A tick with nothing new appends nothing and prints
`nothing to do`"; §7.4: nothing is planned or crossed while an escalation is open). Verdict: paper error (the
transcript leaves out the idle fifth tick its own step list plays).

## facts

"The escalation is written once across all ticks" (`journal` fact, kind `escalated`, count 1), "no PR" (`prs`
count 0), "`waiting.md` named the escalation, then is empty" (facts before and after the reject): all asserted, all
hold.
