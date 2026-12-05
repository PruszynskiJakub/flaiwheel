#!/bin/bash
# usage: run.sh <name> <cwd> [extra claude args...]; PROMPT env = brief
B=/private/tmp/claude-501/s/469081442737/scratchpad/tool-probe
name=$1; cwd=$2; shift 2
cd "$cwd" || exit 1
for v in $(env | grep -E '^(CLAUDECODE|CLAUDE_CODE_[A-Z_]*)=' | cut -d= -f1); do unset $v; done
timeout ${TO:-180} claude -p "$PROMPT" --model haiku --output-format stream-json --verbose "$@" < /dev/null > $B/out/$name.jsonl 2> $B/out/$name.err
echo "$name exit=$?"
