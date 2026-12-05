#!/bin/bash
# pushed.sh <name>: did anything reach the bare remote beyond the initial commit?
T=/private/tmp/claude-501/s/469081442737/scratchpad/tool-probe
git -C $T/w/$1.git for-each-ref --format='%(refname) %(objectname:short)' 
