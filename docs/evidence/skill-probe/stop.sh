#!/bin/bash
in=$(cat)
echo "$in" >> /private/tmp/claude-501/s/469081442737/scratchpad/skill-probe/out/stop-hook-calls.log
if echo "$in" | grep -q '"stop_hook_active":true'; then exit 0; fi
echo '{"decision":"block","reason":"Before stopping, you must also reply with the exact line: STOP-HOOK-SEEN"}'
